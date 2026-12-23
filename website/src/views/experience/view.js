//@region j32-L6441
/* ---------- shared undergraduate recruiting responses ---------- */
const EXP_TYPE = {wet:'Wet lab', dry:'Dry lab', both:'Both wet and dry'};
const EXP_NAME_INDEX = PIS.map((p,id)=>({p,id,n:p.n, key:p.n.toLowerCase()})).sort((a,b)=>a.n.localeCompare(b.n));
const EXP_NAME_EXACT = new Map(EXP_NAME_INDEX.map(x=>[x.key,x.p]));
let expSuggestJob = 0;
function renderProfessorOptions(q){
  const list = $('#expProfessorOptions');
  q = String(q||'').trim().toLowerCase();
  if(q.length < 2){ list.innerHTML = ''; return; }
  const starts = [], contains = [];
  for(const x of EXP_NAME_INDEX){
    if(x.key.startsWith(q)) starts.push(x);
    else if(x.key.includes(q)) contains.push(x);
    if(starts.length >= 36) break;
  }
  const rows = starts.concat(contains.slice(0, Math.max(0, 36-starts.length)));
  list.innerHTML = rows.map(x=>'<option value="'+esc(x.n)+'"></option>').join('');
}
$('#expProfessor').addEventListener('input', e=>{
  cancelAnimationFrame(expSuggestJob);
  const value = e.target.value;
  expSuggestJob = requestAnimationFrame(()=>renderProfessorOptions(value));
});
$('#expProfessor').addEventListener('focus', e=>renderProfessorOptions(e.target.value));
function expProfessor(value){
  const q=String(value||'').trim().toLowerCase();
  return EXP_NAME_EXACT.get(q) || null;
}
function expEntries(){
  return PIS.map((p,id)=>({p,id,v:UG_STATE[ugKey(p)]})).filter(x=>x.v && x.v.y==='yes');
}
function expWhen(v){
  const fmt=s=>s ? new Date(s+'T00:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '';
  if(v.startDate || v.endDate) return [fmt(v.startDate),fmt(v.endDate)].filter(Boolean).join(' - ');
  if(v.when) return v.when;
  if(v.recency==='current') return 'Current / this year';
  if(v.recency==='recent') return 'Within the last 1-2 years';
  if(v.recency==='past') return 'More than 2 years ago';
  return 'Time not recorded';
}
function renderExperiences(){
  const rows=expEntries().sort((a,b)=>a.p.n.localeCompare(b.p.n));
  $('#expCount').textContent=plural(rows.length,'experience');
  $('#expList').innerHTML=rows.length ? rows.map(x=>{
    const kind=EXP_TYPE[x.v.workType] || 'Work type not recorded';
    const cls=x.v.workType==='wet'?'wet':x.v.workType==='dry'?'dry':'';
    return '<div class="experience-row"><button class="experience-person" data-exp-open="'+x.id+'">'+esc(x.p.n)+'</button>'+ 
      '<span class="experience-when">'+esc(expWhen(x.v))+'</span>'+ 
      '<span class="experience-kind '+cls+'">'+esc(kind)+'</span>'+ 
      '<button class="experience-remove" data-exp-remove="'+x.id+'" title="Remove this experience" aria-label="Remove '+esc(x.p.n)+'">&times;</button></div>';
  }).join('') : '<div class="experience-empty">No experiences saved yet.</div>';
}
$('#expSave').addEventListener('click',()=>{
  const p=expProfessor($('#expProfessor').value), startDate=$('#expStart').value, endDate=$('#expEnd').value, workType=$('#expType').value;
  if(!p){ $('#expStatus').textContent='Choose a professor from the Emory directory.'; $('#expProfessor').focus(); return; }
  if(!startDate){ $('#expStatus').textContent='Choose a start date.'; $('#expStart').focus(); return; }
  if(endDate && endDate < startDate){ $('#expStatus').textContent='End date must be after the start date.'; $('#expEnd').focus(); return; }
  if(!workType){ $('#expStatus').textContent='Choose wet lab, dry lab, or both.'; $('#expType').focus(); return; }
  UG_STATE[ugKey(p)]={y:'yes',professor:p.n,professorKey:ugKey(p),startDate,endDate,workType,responseStatus:'pending_monthly_merge',submitted:new Date().toISOString()};
  UG_PERSISTED=storeJSON(UG_KEY,UG_STATE);
  $('#expStatus').textContent=UG_PERSISTED ? 'Response recorded for the next monthly dataset update.' : 'This browser could not record the response.';
  if(UG_PERSISTED){ $('#expProfessor').value=''; $('#expStart').value=''; $('#expEnd').value=''; $('#expType').value=''; }
  renderExperiences();
});
$('#expExport').addEventListener('click',()=>{
  const responses=expEntries().map(x=>({
    professor:x.p.n, professorKey:ugKey(x.p), startDate:x.v.startDate||'', endDate:x.v.endDate||'',
    workType:x.v.workType||'', submitted:x.v.submitted||'', responseStatus:'pending_monthly_merge'
  }));
  if(!responses.length){ $('#expStatus').textContent='No responses to download yet.'; return; }
  const payload={schema:'emory-lab-atlas.recruiting-responses.v1',generated:new Date().toISOString(),responses};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}), url=URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download='emory_lab_atlas_recruiting_responses_'+new Date().toISOString().slice(0,10)+'.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),0);
  $('#expStatus').textContent=plural(responses.length,'response')+' downloaded for the monthly dataset merge.';
});
$('#expList').addEventListener('click',e=>{
  const open=e.target.closest('[data-exp-open]');
  if(open){ openProfile(+open.dataset.expOpen); return; }
  const remove=e.target.closest('[data-exp-remove]');
  if(!remove) return;
  const p=PIS[+remove.dataset.expRemove];
  if(p){ ugClear(p); $('#expStatus').textContent='Removed.'; renderExperiences(); }
});
renderExperiences();


//@endregion j32-L6441
//@region j33-L13057

(function(){
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const V1_KEY='emoryLabAtlas.undergraduate.v1';
  const V2_KEY='emoryLabAtlas.recruitingResponses.v2';
  const CONSENT_KEY='emoryLabAtlas.consent.v1';
  const STATUSES=['not_contacted','emailed','replied','interviewing','joined','declined'];
  const STATUS_LABEL={not_contacted:'Not contacted',emailed:'Emailed',replied:'Replied',interviewing:'Interviewing',joined:'Joined',declined:'Declined'};
  const ROLE_LABEL={volunteer:'Volunteer',for_credit:'For credit',paid:'Paid',honors_thesis:'Honors thesis',summer_program:'Summer program',work_study:'Work-study',other:'Other'};
  const WORK_LABEL={wet:'Wet lab',dry:'Dry lab',both:'Both wet and dry'};
  const MENTOR_LABEL={pi:'PI',postdoc:'Postdoc',grad_student:'Grad student',staff:'Staff'};
  const FOUND_LABEL={cold_email:'Cold email',class_contact:'Class/professor contact',program:'Program',referral:'Friend/referral',other:'Other'};
  const readJSON=(k,f)=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v):f}catch(e){return f}};
  const writeJSON=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){return false}};
  const keyOf=p=>String((p&&(p.e||p.em))||(p&&p.n)||'').toLowerCase().trim();
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today=()=>new Date().toISOString().slice(0,10);
  const reduceMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  let apiMode=false, serverUp=false, me=null, aggregates={}, localState=readJSON(V2_KEY,{schema:'emory-lab-atlas.recruiting-responses.v2',experiences:[],marks:{},imported:false});
  if(!Array.isArray(localState.experiences)) localState.experiences=[];
  if(!localState.marks) localState.marks={};
  const PIS_REF=(typeof PIS!=='undefined'?PIS:(window.PIS||[]));

  function migrateV1(){
    const old=readJSON(V1_KEY,null); if(!old || localState._v1Migrated) return;
    Object.keys(old).forEach(k=>{const v=old[k]; if(!v||v.y!=='yes') return;
      localState.experiences.push({id:'local-'+crypto.randomUUID(),professor_key:k,professor_name:v.professor||k,start_date:v.startDate||'',end_date:v.endDate||'',work_type:v.workType||'',role:'',hours_per_week:null,mentor:'',found_via:'',recommend:'',note:'',created:v.submitted||new Date().toISOString(),updated:v.submitted||new Date().toISOString()});
    });
    localState._v1Migrated=true; writeJSON(V2_KEY,localState);
  }
  migrateV1();

  const LocalAdapter={
    async listExperiences(){return localState.experiences.filter(x=>!x.deleted_at)},
    async saveExperience(x){x.id=x.id||'local-'+crypto.randomUUID(); x.updated=new Date().toISOString(); if(!x.created)x.created=x.updated; const i=localState.experiences.findIndex(y=>y.id===x.id); if(i>=0)localState.experiences[i]=x; else localState.experiences.push(x); writeJSON(V2_KEY,localState); return x},
    async deleteExperience(id){const x=localState.experiences.find(y=>String(y.id)===String(id)); if(x)x.deleted_at=new Date().toISOString(); writeJSON(V2_KEY,localState)},
    async listMarks(){return Object.values(localState.marks)},
    async setMark(key,m){m.professor_key=key; m.updated=new Date().toISOString(); if(m.status&&!m.status_at)m.status_at=today(); localState.marks[key]=m; writeJSON(V2_KEY,localState); return m},
    async getAggregates(){return {}},
    async export(){return {...localState,generated:new Date().toISOString()}},
    async importLocal(){return {imported:0}}
  };
  async function api(path, opts){opts=opts||{}; opts.headers=Object.assign({'Content-Type':'application/json','X-Atlas-Request':'1'},opts.headers||{}); const r=await fetch(path,opts); if(!r.ok)throw new Error(await r.text()); return r.json()}
  const ApiAdapter={
    async listExperiences(){return (await api('/api/experiences')).experiences},
    async saveExperience(x){const id=x.id&&!String(x.id).startsWith('local-')?x.id:null; return (await api(id?'/api/experiences/'+id:'/api/experiences',{method:id?'PATCH':'POST',body:JSON.stringify(x)})).experience},
    async deleteExperience(id){await api('/api/experiences/'+id,{method:'DELETE'})},
    async listMarks(){return (await api('/api/marks')).marks},
    async setMark(key,m){return (await api('/api/marks/'+encodeURIComponent(key),{method:'PUT',body:JSON.stringify(m)})).mark},
    async getAggregates(){return (await api('/api/aggregates')).aggregates||{}},
    async export(){return api('/api/me/export')},
    async importLocal(){return api('/api/import',{method:'POST',body:JSON.stringify(localState)})}
  };
  const store=()=>apiMode?ApiAdapter:LocalAdapter;

  window.AtlasStore={listExperiences:()=>store().listExperiences(),saveExperience:x=>store().saveExperience(x),deleteExperience:id=>store().deleteExperience(id),listMarks:()=>store().listMarks(),setMark:(k,m)=>store().setMark(k,m),getAggregates:()=>store().getAggregates()};
  const byName=new Map(PIS_REF.map(p=>[String(p.n).toLowerCase(),p]));
  function expProfessor(value){return byName.get(String(value||'').trim().toLowerCase())||null}
  function professorByKey(k){return PIS_REF.find(p=>keyOf(p)===k)||null}
  function setStatus(msg,ok){const s=$('#expStatus'); if(s){s.textContent=msg||''; s.classList.toggle('ok',!!ok)}}
  function hasConsent(){return !!readJSON(CONSENT_KEY,null)}
  function needConsent(){const ok=hasConsent(), box=$('#expConsent'), f=$('#expForm'); if(box)box.hidden=ok; if(f){f.classList.toggle('needs-consent',!ok); if(ok){f.removeAttribute('inert'); f.removeAttribute('aria-disabled')} else {f.setAttribute('inert',''); f.setAttribute('aria-disabled','true')}}}
  function flagConsent(){const box=$('#expConsent'); if(!box)return; box.hidden=false; box.scrollIntoView({behavior:reduceMotion()?'auto':'smooth',block:'center'}); box.classList.remove('attn'); void box.offsetWidth; box.classList.add('attn'); const b=$('#expConsentAccept'); if(b)b.focus({preventScroll:true})}
  /* ---- stepped form ---- */
  const STYLE_LABEL={independent:'Independent',mentored:'Closely mentored',collaborative:'Collaborative',structured:'Structured',flexible:'Flexible'};
  const PI_LABEL={daily:'Daily',weekly:'Weekly',monthly:'Monthly',rarely:'Rarely'};
  const OPP_LABEL={presentations:'Presentations',posters:'Posters',publications:'Publications',clinical:'Clinical exposure',independent_project:'Independent project'};
  const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const LAST_STEP=3;
  let step=0, tried=new Set();
  let lastSavedId='';
  const radio=n=>{const r=document.querySelector('#expForm input[name="'+n+'"]:checked'); return r?r.value:''};
  const setRadio=(n,v)=>$$('#expForm input[name="'+n+'"]').forEach(r=>{r.checked=!!v&&r.value===v});
  const checks=n=>$$('#expForm input[name="'+n+'"]:checked').map(r=>r.value);
  const setChecks=(n,vals)=>{const s=new Set(vals||[]); $$('#expForm input[name="'+n+'"]').forEach(r=>{r.checked=s.has(r.value)})};
  const oppList=v=>Array.isArray(v)?v:String(v||'').split(',').filter(Boolean);
  function fillDateSelects(){
    const yNow=new Date().getFullYear(), mo='<option value="">Month</option>'+MONTHS.map((m,i)=>'<option value="'+String(i+1).padStart(2,'0')+'">'+m+'</option>').join('');
    let yr='<option value="">Year</option>'; for(let y=yNow+1;y>=yNow-25;y--) yr+='<option value="'+y+'">'+y+'</option>';
    ['#xfStartM','#xfEndM'].forEach(s=>$(s).innerHTML=mo); ['#xfStartY','#xfEndY'].forEach(s=>$(s).innerHTML=yr);
  }
  const ymValue=(m,y)=>m&&y?y+'-'+m+'-01':'';
  function syncDates(){
    $('#expStart').value=ymValue($('#xfStartM').value,$('#xfStartY').value);
    $('#expEnd').value=$('#xfOngoing').checked?'':ymValue($('#xfEndM').value,$('#xfEndY').value);
    $('#xfFEnd').hidden=$('#xfOngoing').checked;
  }
  function setDate(prefix,v){const m=/^(\d{4})-(\d{2})/.exec(v||''); $(prefix+'M').value=m?m[2]:''; $(prefix+'Y').value=m?m[1]:''}
  function syncHidden(){$('#expType').value=radio('xf_type'); $('#expRole').value=checks('xf_role').join(','); $('#expMentor').value=radio('xf_mentor'); $('#expFound').value=radio('xf_found'); syncDates()}

  function monthIndex(s){const m=/^(\d{4})-(\d{2})/.exec(s||''); return m?(+m[1]*12 + +m[2]-1):null}
  function shortMonth(s){const m=/^(\d{4})-(\d{2})/.exec(s||''); return m?MONTHS[+m[2]-1].slice(0,3)+' '+String(m[1]).slice(2):''}
  function durationMonths(){
    syncDates(); const a=monthIndex($('#expStart').value); if(a==null)return 0;
    const now=new Date(), b=$('#xfOngoing').checked?now.getFullYear()*12+now.getMonth():monthIndex($('#expEnd').value);
    return b==null?0:Math.max(1,b-a+1);
  }
  function durationLabel(){
    const d=durationMonths(); if(!d)return '';
    const start=shortMonth($('#expStart').value), end=$('#xfOngoing').checked?'now':shortMonth($('#expEnd').value);
    return (start&&end?start+' - '+end+' · ':'') + d + ' month' + (d===1?'':'s');
  }
  function animateCount(el,to){
    if(!el)return; if(reduceMotion()||!to){el.textContent=to?to+' month'+(to===1?'':'s'):''; return}
    const from=Number(el.dataset.months||0), start=performance.now(), dur=260;
    function tick(t){const p=Math.min(1,(t-start)/dur), v=Math.round(from+(to-from)*p); el.textContent=v? v+' month'+(v===1?'':'s'):''; if(p<1)requestAnimationFrame(tick); else el.dataset.months=String(to)}
    requestAnimationFrame(tick);
  }
  function showErr(id,msg){const el=$('#'+id); if(!el)return; const had=!el.hidden; el.textContent=msg||''; el.hidden=!msg; const f=el.closest('.xf-field'); if(f){f.classList.toggle('is-invalid',!!msg); if(msg&&!had&&!reduceMotion()){f.classList.remove('is-shaking'); void f.offsetWidth; f.classList.add('is-shaking'); setTimeout(()=>f.classList.remove('is-shaking'),260)}} $$('#'+(f&&f.id||'_none')+' .xf-input').forEach(i=>i.setAttribute('aria-invalid',msg?'true':'false'))}
  // returns [errorId, message, selectorToFocus] for each problem on step i; also paints them
  function validate(i,paint){
    const errs=[]; syncHidden();
    if(i===0){const v=$('#expProfessor').value.trim(); if(!expProfessor(v)) errs.push(['xfE0',v?'No Emory professor matches "'+v+'". Pick a name from the list.':'Enter the professor whose lab you worked in.','#expProfessor'])}
    if(i===1){
      const sm=$('#xfStartM').value, sy=$('#xfStartY').value;
      if(!sm||!sy) errs.push(['xfEStart','Enter the month and year you started.',!sm?'#xfStartM':'#xfStartY']);
      if(!$('#xfOngoing').checked){const em=$('#xfEndM').value, ey=$('#xfEndY').value;
        if(!em||!ey) errs.push(['xfEEnd','Enter when you finished, or switch on "I still work in this lab".',!em?'#xfEndM':'#xfEndY']);
        else if(sm&&sy&&$('#expEnd').value<$('#expStart').value) errs.push(['xfEEnd','Finish date must be the same as or after the start date.','#xfEndM'])}
    }
    if(i===2&&!radio('xf_type')) errs.push(['xfEType','Choose wet lab, dry lab, or both.','#expForm input[name="xf_type"]']);
    if(paint){const ids={0:['xfE0'],1:['xfEStart','xfEEnd'],2:['xfEType']}[i]||[]; ids.forEach(id=>showErr(id,(errs.find(e=>e[0]===id)||[])[1]))}
    return errs;
  }
  function renderReview(){
    syncHidden(); const p=expProfessor($('#expProfessor').value), f=s=>{const m=/^(\d{4})-(\d{2})/.exec(s||''); return m?MONTHS[+m[2]-1].slice(0,3)+' '+m[1]:''};
    const rows=[['Professor',p?p.n:'',0],['Dates',f($('#expStart').value)+' – '+($('#xfOngoing').checked?'Present':f($('#expEnd').value)),1],['Type of work',WORK_LABEL[radio('xf_type')],2],['Involvement',checks('xf_role').map(k=>ROLE_LABEL[k]).join(', ')||'Not answered',2],['Supervised by',MENTOR_LABEL[radio('xf_mentor')]||'Not answered',2]];
    $('#xfReview').innerHTML=rows.map(r=>'<dt>'+r[0]+'</dt><dd>'+esc(r[1]||'')+'</dd><dd class="ch"><button type="button" data-go="'+r[2]+'">Change<span class="sr-only"> '+r[0].toLowerCase()+'</span></button></dd>').join('');
  }
  function photoForUnit(p){
    const u=(p&&p.units&&p.units[0])||null, unit=u&&(u.id||u.key||u.n);
    const photos=(window.PHOTOS&&window.PHOTOS.unit)||{};
    return unit&&(photos[unit]||photos[String(unit).toLowerCase()]||photos[u.n])||'';
  }
  function initials(name){return String(name||'Lab Atlas').split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]).join('').toUpperCase()||'LA'}
  function updateStepSummaries(){
    const p=expProfessor($('#expProfessor').value), d=durationLabel(), type=WORK_LABEL[radio('xf_type')];
    const sums=[p&&p.n,d,type,checks('xf_opp').map(k=>OPP_LABEL[k]).filter(Boolean).slice(0,2).join(', ')||STYLE_LABEL[radio('xf_style')]||''];
    $$('#xfSteps li').forEach((li,i)=>{let s=li.querySelector('.sum'); if(!s){s=document.createElement('span'); s.className='sum'; li.querySelector('button').appendChild(s)} s.textContent=sums[i]||''});
  }
  function updateCard(){
    syncHidden();
    const card=$('#xfCard'); if(!card)return;
    const p=expProfessor($('#expProfessor').value), d=durationMonths(), type=radio('xf_type');
    const has=!!(p||d||type||checks('xf_role').length||radio('xf_mentor')||radio('xf_style')||radio('xf_pi')||checks('xf_opp').length||radio('xf_found'));
    card.classList.toggle('is-empty',!has);
    $('#xfCardAvatar').textContent=initials(p&&p.n);
    $('#xfCardName').textContent=p?p.n:'Your lab card';
    $('#xfCardDept').textContent=p?(deptOf(p)||'Emory lab'):'Your card builds as you answer';
    const photo=p&&photoForUnit(p); $('#xfCardBanner').style.backgroundImage=photo?'linear-gradient(rgba(0,0,0,.05),rgba(0,0,0,.05)),url("'+photo.replace(/"/g,'%22')+'")':'';
    const width=d?Math.min(100,Math.max(12,d/24*100)):0; $('#xfTimeBar').style.width=width+'%'; $('#xfTimeLabel').textContent=durationLabel(); $('#xfTimePulse').classList.toggle('is-live',$('#xfOngoing').checked&&!!d);
    $('#xfAxisDot').style.left=type==='wet'?'6%':type==='dry'?'94%':type==='both'?'50%':'50%';
    const tags=[
      ...checks('xf_role').map(k=>ROLE_LABEL[k]), MENTOR_LABEL[radio('xf_mentor')]&&'Supervised by '+MENTOR_LABEL[radio('xf_mentor')], STYLE_LABEL[radio('xf_style')],
      PI_LABEL[radio('xf_pi')]&&'PI '+PI_LABEL[radio('xf_pi')].toLowerCase(), ...checks('xf_opp').map(k=>OPP_LABEL[k]), FOUND_LABEL[radio('xf_found')]
    ].filter(Boolean);
    $('#xfCardTags').innerHTML=tags.map(t=>'<span>'+esc(t)+'</span>').join('');
    animateCount($('#xfDuration'),d);
    updateStepSummaries();
    if(window.xfSheen) window.xfSheen();
  }
  function goStep(n,opts){
    opts=opts||{}; n=Math.max(0,Math.min(LAST_STEP,n));
    if(n>step&&!opts.force){for(let i=step;i<n;i++){const e=validate(i,true); if(e.length){tried.add(i); if(i!==step)goStep(i,{force:true,quiet:true}); const t=$(e[0][2]); if(t)t.focus(); return false}}}
    const old=step; step=n; closeList();
    const stage=$('#xfStage'), fromH=stage?stage.offsetHeight:0;
    // the step being left stays on screen for a moment and slides away under the new one
    const leaving=(!opts.quiet&&!reduceMotion()&&old!==n)?$('#expForm .xf-step[data-step="'+old+'"]'):null;
    $$('#expForm .xf-step').forEach(s=>{s.hidden=+s.dataset.step!==n; s.classList.remove('is-forward','is-back','is-leaving-fwd','is-leaving-back'); if(+s.dataset.step===n&&!opts.quiet&&!reduceMotion())s.classList.add(n>=old?'is-forward':'is-back')});
    if(leaving){leaving.hidden=false; leaving.classList.add(n>=old?'is-leaving-fwd':'is-leaving-back'); clearTimeout(leaving._lt); leaving._lt=setTimeout(()=>{if(+leaving.dataset.step!==step)leaving.hidden=true; leaving.classList.remove('is-leaving-fwd','is-leaving-back')},320)}
    if(stage&&!opts.quiet&&!reduceMotion()){const toH=stage.offsetHeight; stage.style.height=fromH+'px'; requestAnimationFrame(()=>{stage.style.height=toH+'px'; setTimeout(()=>{stage.style.height=''},340)})}
    $$('#xfSteps li').forEach((li,i)=>{if(i===n)li.setAttribute('aria-current','step'); else li.removeAttribute('aria-current'); li.classList.toggle('done',i<n)});
    $('#xfBar').style.width=((n+1)/(LAST_STEP+1)*100)+'%';
    $('#xfBack').hidden=n===0; $('#xfNext').hidden=n===LAST_STEP; $('#expSave').hidden=n!==LAST_STEP; $('#xfKbd').hidden=n===LAST_STEP;
    if(n===LAST_STEP) renderReview();
    updateCard();
    if(!opts.quiet){const first=n===0?$('#expProfessor'):$('#xfQ'+n); if(first)first.focus({preventScroll:true}); const top=$('#expForm').getBoundingClientRect().top; if(top<0)$('#expForm').scrollIntoView({block:'start',behavior:reduceMotion()?'auto':'smooth'})}
    return true;
  }
  function fillForm(x){
    $('#expEditId').value=x&&x.id||''; $('#expProfessor').value=x&&x.professor_name||'';
    setDate('#xfStart',x&&x.start_date); setDate('#xfEnd',x&&x.end_date); $('#xfOngoing').checked=!!(x&&x.start_date&&!x.end_date);
    setRadio('xf_type',x&&x.work_type); setChecks('xf_role',oppList(x&&x.role)); setRadio('xf_mentor',x&&x.mentor); setRadio('xf_found',x&&x.found_via);
    setRadio('xf_style',x&&x.lab_style); setRadio('xf_pi',x&&x.pi_contact); setChecks('xf_opp',oppList(x&&x.opportunities));
    $('#expHours').value=x&&x.hours_per_week!=null?x.hours_per_week:''; $('#expRecommend').value='';
    $('#expCancel').hidden=!x;
    $('#expFormHead').textContent=x?'Edit experience':'Add an experience'; $('#expSave').textContent=x?'Save changes':'Save experience';
    tried.clear(); ['xfE0','xfEStart','xfEEnd','xfEType'].forEach(id=>showErr(id,'')); showPicked(expProfessor($('#expProfessor').value));
    syncHidden(); updateCard(); goStep(0,{force:true,quiet:true});
  }
  function collectForm(){
    for(let i=0;i<LAST_STEP;i++){const e=validate(i,true); if(e.length){goStep(i,{force:true,quiet:true}); const t=$(e[0][2]); if(t)t.focus(); throw new Error('Fix the highlighted answer to save.')}}
    const p=expProfessor($('#expProfessor').value);
    // hours_per_week and recommend are no longer asked; keep an edited record's old hours, never send a rating
    return {id:$('#expEditId').value||undefined,professor_key:keyOf(p),professor_name:p.n,start_date:$('#expStart').value,end_date:$('#expEnd').value,work_type:radio('xf_type'),role:checks('xf_role').join(','),hours_per_week:$('#expHours').value?Number($('#expHours').value):null,mentor:radio('xf_mentor'),found_via:radio('xf_found'),recommend:'',lab_style:radio('xf_style'),pi_contact:radio('xf_pi'),opportunities:checks('xf_opp')};
  }

  /* ---- professor combobox ---- */
  const profInput=$('#expProfessor'), profList=$('#xfProfList');
  let profOpts=[], profActive=-1;
  const deptOf=p=>{const u=(p.units||[])[0]; return u&&u.n||''};
  function searchProfessors(q){
    q=q.trim().toLowerCase(); if(q.length<2) return [];
    const a=[], b=[];
    for(const p of PIS_REF){const n=p._n||String(p.n).toLowerCase(); if(n.startsWith(q)||n.split(/[\s-]+/).some(w=>w.startsWith(q))){a.push(p); if(a.length>=8)break} else if(b.length<8&&n.includes(q)) b.push(p)}
    return a.concat(b).slice(0,8);
  }
  function hl(name,q){const i=name.toLowerCase().indexOf(q.trim().toLowerCase()); if(i<0||!q.trim())return esc(name); const j=i+q.trim().length; return esc(name.slice(0,i))+'<mark>'+esc(name.slice(i,j))+'</mark>'+esc(name.slice(j))}
  function closeList(){if(!profList)return; profList.hidden=true; profInput.setAttribute('aria-expanded','false'); profInput.removeAttribute('aria-activedescendant'); profActive=-1}
  function setActive(i){profActive=i; $$('#xfProfList .xf-opt').forEach((o,k)=>o.setAttribute('aria-selected',k===i?'true':'false')); const o=$('#xfOpt'+i); if(o){profInput.setAttribute('aria-activedescendant',o.id); o.scrollIntoView({block:'nearest'})}}
  function openList(){
    const q=profInput.value; profOpts=searchProfessors(q);
    if(q.trim().length<2){closeList(); return}
    profList.innerHTML=profOpts.length?profOpts.map((p,i)=>'<li class="xf-opt is-entering" style="animation-delay:'+Math.min(i,7)*30+'ms" role="option" id="xfOpt'+i+'" aria-selected="false" data-i="'+i+'"><span class="nm">'+hl(p.n,q)+'</span><span class="dp">'+esc(deptOf(p))+'</span></li>').join(''):'<li class="xf-empty" role="presentation">No one in the Emory directory matches that. Try a last name, or check the spelling.</li>';
    profList.hidden=false; profInput.setAttribute('aria-expanded','true'); if(profOpts.length)setActive(0);
  }
  function showPicked(p){const el=$('#xfPicked'); if(!el)return; el.hidden=!p; el.innerHTML=p?'<span class="xf-ok" aria-hidden="true">&#10003;</span><span><b>'+esc(p.n)+'</b>'+(deptOf(p)?' · '+esc(deptOf(p)):'')+'</span>':''}
  function choose(p){const active=$('#xfOpt'+profActive); if(active&&!reduceMotion())active.classList.add('is-picked'); setTimeout(()=>{profInput.value=p.n; closeList(); showPicked(p); showErr('xfE0',''); updateCard()},reduceMotion()?0:90)}
  if(profInput){
    profInput.addEventListener('input',()=>{showPicked(expProfessor(profInput.value)); if(tried.has(0))validate(0,true); else showErr('xfE0',''); openList(); updateCard()});
    profInput.addEventListener('focus',()=>{if(!expProfessor(profInput.value))openList()});
    profInput.addEventListener('keydown',e=>{
      const open=!profList.hidden&&profOpts.length;
      if(e.key==='ArrowDown'){e.preventDefault(); if(profList.hidden)openList(); else if(open)setActive((profActive+1)%profOpts.length)}
      else if(e.key==='ArrowUp'&&open){e.preventDefault(); setActive((profActive-1+profOpts.length)%profOpts.length)}
      else if(e.key==='Enter'&&open&&profActive>=0){e.preventDefault(); e.stopPropagation(); choose(profOpts[profActive])}
      else if(e.key==='Escape'&&!profList.hidden){e.preventDefault(); closeList()}
    });
    profInput.addEventListener('blur',()=>setTimeout(()=>{closeList(); if(profInput.value.trim()&&!expProfessor(profInput.value))validate(0,true)},120));
    profList.addEventListener('mousedown',e=>{const o=e.target.closest('.xf-opt'); if(o){e.preventDefault(); choose(profOpts[+o.dataset.i])}});
  }

  /* ---- step wiring ---- */
  function initStepper(){
    const form=$('#expForm'); if(!form)return;
    fillDateSelects();
    form.addEventListener('submit',e=>e.preventDefault());
    form.addEventListener('change',e=>{syncHidden(); if(tried.has(step))validate(step,true); if(e.target.id==='xfOngoing'&&e.target.checked)showErr('xfEEnd',''); updateCard(); if(step===LAST_STEP)renderReview()});
    form.addEventListener('keydown',e=>{
      if(e.key!=='Enter'||e.isComposing||e.target.tagName==='TEXTAREA'||e.target.tagName==='BUTTON')return;
      if(e.target.id==='expProfessor'&&!profList.hidden&&profOpts.length)return;
      e.preventDefault(); if(step<LAST_STEP)goStep(step+1);
    });
    $('#xfNext').addEventListener('click',()=>goStep(step+1));
    $('#xfBack').addEventListener('click',()=>goStep(step-1));
    form.addEventListener('click',e=>{const b=e.target.closest('[data-go]'); if(b){e.preventDefault(); goStep(+b.dataset.go)}});
    // optional single-choice chips: tapping the selected one again clears it
    let wasChecked=null;
    form.addEventListener('pointerdown',e=>{const r=e.target.closest('.xf-chip')?.querySelector('input[type=radio]'); wasChecked=r&&r.checked?r:null});
    form.addEventListener('click',e=>{const r=e.target.closest('.xf-chip input[type=radio]'); if(r&&r===wasChecked){r.checked=false; wasChecked=null; syncHidden(); updateCard(); if(step===LAST_STEP)renderReview()}});
    updateCard(); goStep(0,{force:true,quiet:true});
  }
  initStepper();
  const monthYear=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric'});
  function expWhen(x){const f=s=>s?monthYear.format(new Date(s+'T00:00:00')):''; return [f(x.start_date),x.end_date?f(x.end_date):'Ongoing'].filter(Boolean).join(' - ')}

  async function renderExperiences(){
    const rows=(await store().listExperiences()).sort((a,b)=>(b.updated||'').localeCompare(a.updated||''));
    $('#expCount').textContent=rows.length===1?'1 experience':rows.length+' experiences';
    $('#expList').innerHTML=rows.length?rows.map((x,i)=>'<div class="experience-row v88 '+(String(x.id)===String(lastSavedId)?'is-saved':'')+'" style="animation-delay:'+Math.min(i,8)*35+'ms">'+
      '<button class="experience-person" data-exp-open="'+esc(x.professor_key)+'">'+esc(x.professor_name)+'</button>'+
      '<span class="experience-when">'+esc(expWhen(x))+'</span>'+
      '<span class="experience-meta"><b>'+esc(WORK_LABEL[x.work_type]||'Work type not recorded')+'</b>'+esc([oppList(x.role).map(k=>ROLE_LABEL[k]).filter(Boolean).join(', '),MENTOR_LABEL[x.mentor]?'Supervised by '+MENTOR_LABEL[x.mentor].toLowerCase().replace('pi','the PI'):''].filter(Boolean).join(' · '))+'</span>'+
      '<span class="experience-kind '+esc(x.work_type==='wet'?'wet':x.work_type==='dry'?'dry':'')+'">'+esc([STYLE_LABEL[x.lab_style],PI_LABEL[x.pi_contact]?'PI contact '+PI_LABEL[x.pi_contact].toLowerCase():'',oppList(x.opportunities).map(o=>OPP_LABEL[o]).filter(Boolean).join(', ')].filter(Boolean).join(' · ')||'No details yet')+'</span>'+
      '<span class="experience-actions-mini"><button data-exp-edit="'+esc(x.id)+'">Edit</button><button data-exp-remove="'+esc(x.id)+'">Delete</button></span></div>').join(''):'<div class="experience-empty xf-empty-state"><svg viewBox="0 0 120 82" aria-hidden="true"><path d="M18 60h84M28 60V21h64v39M39 31h22M39 42h42M39 52h30"/><path d="M82 18l12 12-12 12"/></svg><span>No experiences saved yet.</span><button type="button" data-exp-start>Add the first lab card</button></div>';
    if(lastSavedId)setTimeout(()=>{lastSavedId=''},950);
    updateUgState(rows); renderMarks(); updateFilters();
  }
  async function renderMarks(){
    const marks=(await store().listMarks()).filter(m=>m.starred||m.status&&m.status!=='not_contacted');
    $('#markCount').textContent=marks.length===1?'1 professor':marks.length+' professors';
    $('#markList').innerHTML=marks.length?marks.map((m,i)=>{const p=professorByKey(m.professor_key);return '<div class="experience-row v88" style="animation-delay:'+Math.min(i,8)*35+'ms"><button class="experience-person" data-exp-open="'+esc(m.professor_key)+'">'+esc(p?p.n:m.professor_key)+'</button><span class="experience-when">'+esc((s=>s?'Updated '+new Date(s).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'')(m.status_at||m.updated||''))+'</span><span class="experience-meta"><b>'+esc(m.starred?'Starred':'Tracked')+'</b>'+esc(STATUS_LABEL[m.status]||m.status||'Not contacted')+'</span><span></span><span class="experience-actions-mini"><button data-mark-clear="'+esc(m.professor_key)+'">Clear</button></span></div>'}).join(''):'<div class="experience-empty xf-empty-state"><svg viewBox="0 0 120 82" aria-hidden="true"><path d="M30 64h60M42 64V22h36v42M50 32h20M50 44h20"/><path d="M78 22l14 7-14 7"/></svg><span>No outreach marks saved yet.</span></div>';
  }
  function updateUgState(rows){
    window.UG_STATE={}; rows.forEach(x=>{window.UG_STATE[x.professor_key]={y:'yes',professor:x.professor_name,professorKey:x.professor_key,startDate:x.start_date,endDate:x.end_date,workType:x.work_type,role:x.role,updated:(x.updated||'').slice(0,10)}})
  }

  window.ugInfo=function(p){return window.UG_STATE&&window.UG_STATE[keyOf(p)]||null};
  window.ugPass=function(p,mode){const local=window.ugInfo(p), agg=aggregates[keyOf(p)]; if(!mode)return true; if(mode==='yes')return !!local||!!agg; if(mode==='recent')return !!local||!!agg; if(mode==='many')return !!(agg&&agg.n_students>=3); return true};
  window.ugStats=function(){let out={yes:0,recent:0,many:0}; PIS_REF.forEach(p=>{if(window.ugPass(p,'yes'))out.yes++; if(window.ugPass(p,'recent'))out.recent++; if(window.ugPass(p,'many'))out.many++}); return out};
  window.ugBadge=function(p){const a=aggregates[keyOf(p)]; return a?'<span class="ug-badge">Undergrad reports</span>':''};
  function updateFilters(){
    const d=$('#dUg'); if(d){d.parentElement.hidden=false; d.innerHTML='<option value="">Any</option><option value="yes">Takes undergrads (symposium, honors thesis or my notes)</option><option value="many">Reported by 3+ students (my notes)</option>'}
    const f=$('#fUg'); if(f){f.parentElement.hidden=false; f.className='seg wrap'; f.innerHTML='<button data-ug="" aria-pressed="true">Any</button><button data-ug="yes" aria-pressed="false">Takes undergrads</button><button data-ug="many" aria-pressed="false">Reported by 3+ students (my notes)</button>'}
    const c=$('#fUgCount'), n=window.ugStats(); if(c)c.textContent=n.yes?String(n.yes).replace(/\B(?=(\d{3})+(?!\d))/g,',')+' professors with local or community undergrad evidence.':'No undergrad experience evidence yet.';
  }

  async function injectProfileControls(id){
    const p=PIS_REF[id], key=keyOf(p), sheet=$('#sheet'); if(!p||!sheet)return;
    sheet.querySelectorAll('.profile-mark,.profile-openness').forEach(x=>x.remove());
    const marks=await store().listMarks(), mark=marks.find(m=>m.professor_key===key)||{professor_key:key,starred:false,status:'not_contacted'};
    const agg=aggregates[key];
    const opts=STATUSES.map(s=>'<option value="'+s+'" '+(mark.status===s?'selected':'')+'>'+STATUS_LABEL[s]+'</option>').join('');
    const box=document.createElement('div'); box.className='profile-mark'; box.innerHTML='<div class="profile-mark-row"><label>Outreach status<select id="profileMarkStatus">'+opts+'</select></label><button id="profileStar">'+(mark.starred?'Starred':'Star')+'</button></div><p class="field-note">Saved '+(apiMode?'to your server account.':'in this browser.')+'</p>';
    const acts=sheet.querySelector('.acts'); sheet.insertBefore(box,acts||null);
    if(agg){const op=document.createElement('div'); op.className='profile-openness'; op.innerHTML='<b>Professor openness</b><p>'+esc(agg.n_students)+' students reported working here since '+esc(agg.earliest_year||'an unknown year')+'. Work mix: '+esc(Object.entries(agg.work_type_counts||{}).map(([k,v])=>(WORK_LABEL[k]||k)+': '+v).join(', ')||'not enough detail')+'. Common roles: '+esc(Object.keys(agg.role_counts||{}).slice(0,3).map(k=>ROLE_LABEL[k]||k).join(', ')||'not enough detail')+'.</p>'; sheet.insertBefore(op,acts||null)}
    $('#profileStar').onclick=async()=>{mark.starred=!mark.starred; mark.status=$('#profileMarkStatus').value; await store().setMark(key,mark); await renderExperiences(); await injectProfileControls(id)};
    $('#profileMarkStatus').onchange=async e=>{mark.status=e.target.value; mark.status_at=today(); await store().setMark(key,mark); await renderExperiences()};
  }
  const oldOpen=window.openProfile;
  if(typeof oldOpen==='function') window.openProfile=function(id){oldOpen(id); setTimeout(()=>injectProfileControls(id),0)};
  window.renderExperiences=renderExperiences; // v87 go('experience') still calls the global name; without this it overwrites the v88 list

  async function renderAuth(){
    const a=$('#expAuth'); if(!a)return;
    if(apiMode&&me){a.innerHTML='<div><strong>Signed in as '+esc(me.netid||me.display_name)+'</strong><p>Connected mode. Experiences and outreach marks sync to the local Atlas server.</p></div><form id="logoutForm"><button class="act ghost">Sign out</button></form>'; $('#expMode').textContent='Connected mode'; $('#logoutForm').onsubmit=async e=>{e.preventDefault(); await api('/auth/logout',{method:'POST'}); location.reload()};}
    else if(serverUp){a.innerHTML='<div><strong>Not signed in</strong><p>Sign in to save experiences and outreach marks to your account.</p></div><form method="post" action="/auth/login"><button class="act">Sign in with Emory</button></form>'; $('#expMode').textContent='Signed out';}
    else{a.innerHTML='<div><strong>Offline mode</strong><p>Entries stay in this browser. Open the Atlas through its server to sign in and sync.</p></div>'; $('#expMode').textContent='Offline mode';}
  }
  async function initAuth(){
    try{if(!/^https?:$/.test(location.protocol))throw new Error('opened as a file');if(((document.querySelector('meta[name="atlas-server"]')||{}).content||'off')!=='on')throw new Error('no sign-in server');const r=await fetch('/api/me',{credentials:'same-origin'}); if(r.ok){serverUp=true; const j=await r.json(); apiMode=!!j.signed_in; me=j.user||null; if(apiMode){aggregates=await ApiAdapter.getAggregates(); if(!localState.imported&&localState.experiences.length&&confirm('Import your browser-saved Lab Atlas experiences into this signed-in session?')){await ApiAdapter.importLocal(); localState.imported=true; writeJSON(V2_KEY,localState)}}}}catch(e){apiMode=false}
    await renderAuth(); needConsent(); await renderExperiences();
  }
  $('#expConsentAccept')&&($('#expConsentAccept').onclick=()=>{writeJSON(CONSENT_KEY,{version:'v1',at:new Date().toISOString()}); if(window.xfUnlock) window.xfUnlock(); needConsent(); setStatus(''); const f=$('#expForm'); if(f){f.scrollIntoView({behavior:reduceMotion()?'auto':'smooth',block:'start'}); const first=f.querySelector('input,select,textarea,button'); if(first)first.focus({preventScroll:true})}});
  $('#expCancel')&&($('#expCancel').onclick=e=>{e.preventDefault(); fillForm(null); setStatus('Edit cancelled.')});
  $('#expSave')&&$('#expSave').addEventListener('click',async e=>{e.preventDefault(); e.stopImmediatePropagation(); try{if(!hasConsent()){needConsent(); flagConsent(); setStatus('Click “I understand” on the consent notice above first, then save.'); return} const x=collectForm(); const card=$('#xfCard'); if(card&&!reduceMotion()){card.classList.add('is-saving'); const stamp=document.createElement('span'); stamp.className='xf-saved-stamp'; stamp.textContent='Saved'; card.appendChild(stamp); setTimeout(()=>{card.classList.remove('is-saving'); stamp.remove()},820)} const saved=await store().saveExperience(x); lastSavedId=saved.id; fillForm(null); setStatus('Saved. '+saved.professor_name+' is now in your record below.',true); await renderExperiences()}catch(err){setStatus(err.message||String(err))}},true);

  $('#expExport')&&$('#expExport').addEventListener('click',async e=>{e.preventDefault(); e.stopImmediatePropagation(); const payload=await store().export(); const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}), url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='emory_lab_atlas_recruiting_responses_'+today()+'.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),0); setStatus('Downloaded your data.')},true);
  $('#expList')&&$('#expList').addEventListener('click',async e=>{const start=e.target.closest('[data-exp-start]'), open=e.target.closest('[data-exp-open]'), edit=e.target.closest('[data-exp-edit]'), del=e.target.closest('[data-exp-remove]'); if(start){$('#expProfessor').focus(); $('#expForm').scrollIntoView({block:'start',behavior:reduceMotion()?'auto':'smooth'}); return} if(open){const p=professorByKey(open.dataset.expOpen); if(p)window.openProfile(PIS_REF.indexOf(p)); return} if(edit){const rows=await store().listExperiences(), x=rows.find(r=>String(r.id)===String(edit.dataset.expEdit)); if(x){fillForm(x); $('#expProfessor').focus(); setStatus('Editing saved experience.')} return} if(del){if(!confirm('Delete this experience from your Lab Atlas record?'))return; await store().deleteExperience(del.dataset.expRemove); setStatus('Experience deleted.'); await renderExperiences()}},true);
  $('#markList')&&$('#markList').addEventListener('click',async e=>{const open=e.target.closest('[data-exp-open]'), clear=e.target.closest('[data-mark-clear]'); if(open){const p=professorByKey(open.dataset.expOpen); if(p)window.openProfile(PIS_REF.indexOf(p)); return} if(clear){await store().setMark(clear.dataset.markClear,{starred:false,status:'not_contacted'}); await renderExperiences()}},true);
  setTimeout(initAuth,0);
})();

//@endregion j33-L13057
//@region j35-L13694
  /* ---------- the experience form ---------- */
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const card = $1('#xfCard'), shell = $1('.xf-card-shell');
  // the card leans a few degrees toward the pointer
  if(card && shell && !reduce()){
    shell.style.pointerEvents = 'auto';
    shell.addEventListener('pointermove', e=>{
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left)/r.width - .5, y = (e.clientY - r.top)/r.height - .5;
      card.classList.add('is-tilting');
      card.style.setProperty('--ry', (x*7).toFixed(2)+'deg');
      card.style.setProperty('--rx', (-y*5).toFixed(2)+'deg');
    });
    shell.addEventListener('pointerleave', ()=>{
      card.classList.remove('is-tilting');
      card.style.setProperty('--ry','0deg'); card.style.setProperty('--rx','0deg');
    });
  }
  // and catches the light whenever what it says changes
  let sig = null;
  window.xfSheen = function(){
    if(!card) return;
    const s = card.textContent.replace(/\s+/g,' ').trim();
    if(sig !== null && s !== sig && !reduce()){
      card.classList.remove('sheen'); void card.offsetWidth; card.classList.add('sheen');
    }
    sig = s;
  };
  // consent: the notice folds away and one line of light runs down the form
  window.xfUnlock = function(){
    const box = $1('#expConsent'), form = $1('#expForm');
    if(!box || box.hidden || reduce()) return;
    const ghost = box.cloneNode(true);
    ghost.removeAttribute('id'); ghost.querySelectorAll('[id]').forEach(e=>e.removeAttribute('id'));
    ghost.setAttribute('aria-hidden','true');
    box.parentNode.insertBefore(ghost, box);
    const h = box.offsetHeight;
    ghost.style.overflow = 'hidden';
    ghost.animate([
      {height:h+'px', opacity:1, transform:'none'},
      {height:'0px', opacity:0, transform:'translateY(-10px)', marginTop:'0px', marginBottom:'0px', paddingTop:'0px', paddingBottom:'0px', borderWidth:'0px'}
    ], {duration:480, easing:'cubic-bezier(.65,0,.35,1)', fill:'forwards'}).onfinish = ()=>ghost.remove();
    if(form){
      form.style.setProperty('--scan', form.offsetHeight+'px');
      form.classList.remove('is-unlocking'); void form.offsetWidth; form.classList.add('is-unlocking');
      setTimeout(()=>form.classList.remove('is-unlocking'), 1000);
    }
  };
})();


//@endregion j35-L13694
//@region experience-tail

//@endregion experience-tail
