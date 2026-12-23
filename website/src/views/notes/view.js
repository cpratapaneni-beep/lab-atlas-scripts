//@region j32-L10925
/* ---------- NOTES ---------- */
const NOTES = [
  ['Where the rows come from','Nine sheets of the source data, merged on email address and then on name. A person listed on several sheets becomes one record carrying every appointment, which is why the count here is lower than the raw row total.'],
  ['The wet/dry axis','Predicted by the wet/dry model (ml/wetdry.py) and not taken from the source data. It reads every paper title on a record, plus the profile text, grant titles, departments and degrees, and returns a probability of being wet. It was fitted to '+(WD?fmtN(WD.trained_on):'')+' investigators whose records a model read and labeled under a written rubric (a random sample, plus people chosen department by department where it was least sure); one person has since labeled a random 150 of them blind: they agreed with the model\u2019s labels on wet versus not wet for 94% of them, and on the people both of them could judge the model matched their labels 87% of the time against 93% for the labeling model\u2019s, so read the accuracy above as measured against one careful reader (the check is in ml/human_check). It taught itself further from the records it could score with confidence. Every unit also carries a research character that a model assigned (basic science, clinical, public health and so on), shown on its card and on profiles; it guides where to check. A record with few paper titles is also moved toward bench work when it sits in a basic-science department or holds an R01 grant whose title reads as bench work. The measured accuracy is in the disclaimer, reachable from the \u24d8 above. That gives '+fmtN(LABN[1])+' wet, '+fmtN(LABN[4])+' leans wet, '+fmtN(LABN[3])+' hybrid, '+fmtN(LABN[5])+' leans dry and '+fmtN(LABN[2])+' dry, with '+fmtN(LABN[0])+' left unclassified.'],
  ['Why the supplied labels were not used','The source shipped a wet/dry column, and it did not survive inspection. Of its 7,096 rows, 3,725 carry no lab description at all, and 96.8% of those were returned as dry anyway, most at an identical 69%, which is a default rather than a measurement. Rows that did have text were little better: the synthetic chemistry, structural biology and laser spectroscopy labs in Emory College came back dry at the classifier\u2019s 55% floor. Its own stated reason, that dry evidence dominated <em>or wet evidence was insufficient</em>, is the tell. Where the two disagree on which side of the axis a lab sits, the profile shows what that column had said.'],
  ...(WDC ? [['The confidence','Every placed record carries a confidence next to its setting, which is the chance that the call is right. It is not P(wet). The figure comes from how often the model was right on labeled people it had not been trained on, so it is a measured rate, and it never goes above '+pct(WDC.cap)+'. High is '+pct(CONF_LV.high)+' and up, moderate '+pct(CONF_LV.moderate)+' to '+pct(CONF_LV.high - 0.01)+', low below that. On the locked test set, calls rated high were '+confTested('high')+', moderate '+confTested('moderate')+' and low '+confTested('low')+'. Hybrid calls are always low: only '+pct(WDC.hybrid)+' of them held up.']] : []),
  ['Reading a glyph','How much of the circle is filled says which setting it is: solid for all bench work, a small core for mostly bench (or mostly not), a half circle for hybrid, a bare wash for no bench work. How dark the color is conveys how confident the call is: faint near a coin toss, full at 99%. In lists, the confidence is also printed under the glyph.'],
  ['What the settings mean','A setting says what mix of work a record shows, not how sure the call is (that is the confidence). Wet is bench work throughout. Leans wet is mostly bench work with a real share, '+pct(WD_MIX.lean_share)+' or more of its titles, of computational, omics, modeling, cohort or trial work. Hybrid is bench work alongside '+pct(WD_MIX.hybrid_dry_share)+' or more such titles, or a record that sits between the two sides. Leans dry is mostly non-bench work with some bench work of its own, and dry is none. Each title is read for its method as well as its topic, so a systems-immunology paper counts as both. The settings can only see what is on the record: a lab whose computational projects are not yet published reads as plain wet. Where someone who knows the lab has said otherwise, the setting is marked \u2713 corrected, and the model\u2019s own reading is kept beside it.'],
  ['Topic keywords','The only derived field. Terms are ranked by TF-IDF across every lab description, listed topic, and publication title, so they reflect what makes a lab distinctive rather than what is common to all of them.'],
  ['Faculty status','Inactive and emeritus are kept in a separate status field. The specific imported designation appears on the profile. Blank means status unspecified, and the legacy labels have not been independently verified as current.'],
  ['Recruiting responses','Each response records the professor, start and end dates, and wet or dry lab work. Responses are merged into the shared recruiting dataset during the monthly Lab Atlas update.'],
  ['Reading the map','The map opens on the nine schools and institutes, sized by how many investigators they hold. Clicking one flies into its departments, and clicking a department opens the people inside it.'],
  ['Which units appear','The source writes some units twice over and gives anyone who listed two centers a combined row of their own, which turned CHOA into 117 units where it has about a dozen. Repeats are collapsed, each combined row folds into the center it names first, and what remains below eight investigators is left off the map with the count shown on the trail. Nobody is dropped from the directory, which still holds every row.'],
  ['How the graph is wired','Three edge types. Shared topics come from cosine similarity between those same descriptions and are inferred. Shared grants and co-authored papers are stated: two people named on the same award, or both listing the same paper. Amber marks a stated link, solid for an award and dashed for a paper.'],
  ['What holds a link together','Click any line in the investigator graph to see the evidence behind the link. Where two people have no lab description on file, the topic score reflects only a department-name match, and the panel says so.'],
  ['1st, 2nd and 3rd degree in the graph','When the graph is centered on one investigator, the Distance buttons (1st, 2nd, 3rd) set how many rings of people are drawn around them. A degree counts steps along links, not how similar the work is.'+
    '<span class="v119-deg"><b>Centered.</b> The person you searched for or double-clicked, in the middle.</span>'+
    '<span class="v119-deg"><b>1st degree, the inner ring.</b> Tied directly to the centered person by a link type switched on under Show links: named on the same NIH award (Shared grants), both listing the same paper (Co-authored), or among the 18 or fewer people whose research descriptions are closest to theirs (Shared topics). At most 16 are shown. Co-authors and people on the same NIH award come first, those sharing the most papers and awards first; topic matches fill only the places left.</span>'+
    '<span class="v119-deg"><b>2nd degree, the middle ring.</b> Tied directly to someone in the 1st degree, without being in the 1st degree themselves: a colleague of a colleague. At most 6 are added through each 1st-degree person, and 30 in all.</span>'+
    '<span class="v119-deg"><b>3rd degree, the outer ring.</b> Tied directly to someone in the 2nd degree, three steps out. At most 6 are added through each 2nd-degree person, and 40 in all.</span>'+
    '<span class="v119-deg-after">2nd, the default, draws the first two rings and 3rd draws all three. The graph never holds more than 87 people: the centered person plus 16, 30 and 40. On the outer rings, ties are ranked by strength (how close two descriptions are, or how many awards or papers two people share) and the strongest fill each ring first. When the inner ring is full, someone tied directly to the centered person can land on an outer ring; the line to the center still shows. A line is drawn between any two people on screen who are tied, whatever their rings. The rings follow the current settings: with Shared topics off only awards and papers count, and with a lab setting chosen the rings grow only through labs of that setting. <b>A 2nd- or 3rd-degree person has not necessarily worked with the centered investigator, and a Shared topics tie at any degree is inferred, not a collaboration.</b> Click a line to see the evidence behind it.</span>'],
  ['Funding', NIH
    ? 'NIH awards as NIH RePORTER records them, pulled on '+esc(NIH.generated)+' across fiscal years '+esc((NIH.fiscal_years||[]).join(', '))+'. A person\u2019s figure is the full current award of every active project they are a named PI on, as RePORTER shows it; each award links to its RePORTER page. Totals for a school, a department or the whole atlas count each award once, however many PIs share it: '+fmtM(totalMoney)+' across '+fmtN(FUNDED)+' investigators.'
    : 'NIH figures as recorded by NIH RePORTER. Each person\u2019s figure is their own; a total here adds those figures up, so an award shared by several PIs is counted once for each of them, and every such total is labeled \u201csummed per PI\u201d. '+fmtN(FUNDED)+' investigators carry a figure; the rest are not unfunded, their sheet simply had no funding column.'],
  ['Graduate training (GDBBS)', GD
    ? 'Rows marked with a program code are on the faculty directory of one of Emory\u2019s Graduate Division of Biological and Biomedical Sciences PhD programs, read from those directories directly: '+
      fmtN(GD_COUNT)+' of '+fmtN(TOTAL)+' records match a roster, and '+fmtN(GD_ACCEPTING)+' of those are listed as accepting graduate students. '+
      (GD.generated ? 'The rosters were read on '+esc(GD.generated)+'. ' : '')+
      'Names are matched between the directories and these records on surname plus first name or initial, and any form two people share is struck out rather than guessed at, so '+
      (GD_UNMATCHED ? fmtN(GD_UNMATCHED)+' roster entries could not be tied to a record here and are not marked at all. ' : 'every roster entry was tied to a record here. ')+
      '<b>A program roster is a snapshot. Confirm with the program or the lab before relying on it.</b>'
    : 'This page can mark every investigator who is GDBBS graduate faculty, name the programs they take students through (BCDB, MMG, IMP and the rest), and say which of them the rosters list as currently accepting students \u2014 but only from the program faculty directories themselves, which is a fact no part of this file can work out on its own. '+
      'No roster is built into this copy, so nothing is marked. It is added when the atlas is built: '+
      '<b>scripts/gdbbs_scrape.py</b> reads the program directories and writes the roster into the file.'],
  ['Before you contact anyone','These are local records that go stale. Confirm the appointment and the email on the department page before reaching out.']
];
/* Notes carries the two warnings and nothing else. Everything that explains how
   the atlas is built is reference material, and folds away behind the tile. */
const card = ([h,p])=>'<div class="note"><h3>'+h+'</h3><p>'+p+'</p></div>';
const WARN = [
  ['The wet/dry label is predicted, and it is not always right',
   'The wet, dry, or hybrid labels are model-generated predictions, not verified classifications. The model analyzes publication titles, research profiles, grants, and academic backgrounds to estimate each lab’s setting. '+
   (WDT ? 'It has '+pct(WD_ACC)+' overall accuracy on 400 test records, meaning approximately <b>1 in '+WD_ONE_IN+' predictions is incorrect.</b> ' : '')+
   (WDC && WDC.test && WDC.test.levels.high.n && WDC.test.levels.low.n ? 'High-confidence predictions have '+pct(WDC.test.levels.high.right/WDC.test.levels.high.n)+' accuracy in testing, while low-confidence predictions have '+pct(WDC.test.levels.low.right/WDC.test.levels.low.n)+' accuracy and should be treated as guesses. ' : '')+
   'Each classification includes a confidence rating to help users assess its reliability. Hybrid labs are particularly difficult to classify, and limited or misleading information may lead to mislabeling. '+
   fmtN(LABN[0])+' records remain unclassified due to insufficient information. '+
   '<b>Important: These predictions are intended as a starting point for research, not definitive findings. Always confirm a lab’s setting directly before relying on it.</b>'],
  ['NIH active funding is not a lab’s real funding',
   'The funding amounts shown reflect NIH funding only, not a lab’s total funding. '+(NIH
     ? 'Figures come from NIH RePORTER, recorded on '+esc(NIH.generated)+': '+fmtM(totalMoney)+' across '+fmtN(FUNDED)+' investigators. '
     : 'Figures come from source records and have not been independently verified through NIH RePORTER. '+String(fmtM(totalMoney)).replace(/B$/, ' billion').replace(/M$/, ' million')+' is recorded across '+fmtN(FUNDED)+' investigators, but grants shared by multiple investigators may be counted more than once. ')+
   'Other funding sources are excluded, including NSF, DoD, foundations, industry partnerships, clinical trials, donations, and internal university support. Missing funding data does not mean zero funding, and some records lack funding information entirely. Low NIH funding does not indicate an underfunded lab. Labs, particularly in fields like chemistry, physics, and engineering, may rely primarily on non-NIH funding. '+
   '<b>Important: Use these figures only to compare recorded NIH funding activity between investigators, not to assess a lab’s overall financial resources or research capacity.</b>']
];
$('#notesGrid').innerHTML = WARN.map(([h,p])=>
  '<div class="note note-warn"><h3>'+h+'</h3><p>'+p+'</p></div>').join('');
$('#suppGrid').innerHTML = NOTES.map(card).join('');
$('#suppCount').textContent = (NOTES.length+1)+' notes, including the coverage table';
$('#suppTile').addEventListener('click', ()=>{
  const open = $('#suppBody').classList.toggle('on');
  $('#suppTile').setAttribute('aria-expanded', String(open));
});
$('#notesLede').textContent = 'Read these warnings before relying on the two features listed below. Information about data sourcing, how the graph is wired, and coverage by school is listed in the supplemental file below.';
$('#covNote').textContent = 'Where a person appears on more than one sheet, one label follows them across all of their appointments, which is why these columns add up to more than the source\u2019s row count.';

const covCols = LAB_ORDER.filter(l=>LABN[l]>0);
$('#covTable').innerHTML = '<thead><tr><th>School or institute</th><th style="text-align:right">People</th>'+
  covCols.map(l=>'<th style="text-align:right">'+LAB[l].name+'</th>').join('')+'</tr></thead><tbody>'+
  INSTS.map((x,i)=>{ const a=instAgg[i];
    return '<tr><td>'+esc(x.k)+' <span style="color:var(--ink4)">'+esc(x.label)+'</span></td><td class="n">'+fmtN(a.n)+
      '</td>'+covCols.map(l=>'<td class="n">'+fmtN(a.l[l])+'</td>').join('')+'</tr>'; }).join('')+'</tbody>';



//@endregion j32-L10925
//@region notes-tail

//@endregion notes-tail
