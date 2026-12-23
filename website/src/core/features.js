//@region j32-L7028
/* ==V95-SEARCH-BEGIN== */
/* Every search weight and threshold. README's constant table mirrors this object (checked). */
const V95_CONST = {
  MAX_CONCEPTS: 5,
  // query length guard; applies to queries only, never to indexing records
  MAX_QUERY_TOKENS: 100,
  // typo widening: words up to this length are in the deletion map
  TYPO_MAX_LEN: 16,
  // two edits allowed only for words at least this long (short words have too many neighbours)
  TYPO_TWO_EDITS_FROM: 8,
  TYPO_MAX_CANDIDATES: 8,
  // a typed stem of at least this length that occurs in fewer than PREFIX_RARE_DF records is treated
  // as a truncation and reaches its most frequent completions ("cardio" -> cardiology); a more common
  // stem is one too when its top completion occurs in at least PREFIX_DOMINANCE times as many records
  PREFIX_MIN_LEN: 5,
  PREFIX_RARE_DF: 20,
  PREFIX_DOMINANCE: 10,
  SHORTHAND_ANCHOR_MAX_DF: 450,
  PHRASE_STEM_DROP_MAX: 2,
  PHRASE_ENDING_MAX: 4,
  SEMANTIC_TOP_K: 400,
  SEMANTIC_ALPHA: 0.35,
  RELATED_COSINE: 0.68,
  // Directory substring cache entries kept (oldest dropped first)
  DIR_CACHE_MAX: 512,
  RELATED_CAP: 50,
  BM25_K1: 1.5,
  BM25_B: 0.45,
  PAPER_CAP: 0.36,
  UNIT_BOOST: 200000,
  UNIT_SOFT_BOOST: 100000,
  ANSWER_BOOST: 12,
  EXACT_STRONG_BOOST: 90,
  PHRASE_BOOST: 50000
}
/* ==V95-TABLES-BEGIN== */
const V95_TABLES = {
  stop: 'a an and at by for from i in into is it lab labs of on or the to with after again before between both cannot does emory faculty find focus further group interested interest laboratory like looking mentor mentors people research researchers role same school someone study studies university want wants were work working'.split(/\s+/),
  qstop: ('how who whom whose what which where when why am are be been being was do did done have has had having get gets that this these those they them their there than about affect affects affected make makes made making take takes taking need needs doing anyone somebody anything something tell show give know please sophomore freshman').split(/\s+/),
  shorthand: [
    {k:['pmr','pm&r','pm-r','pm/r','pm+r','pm and r','pm n r','pm&rehab','pm & rehab','physiatry'], e:'rehabilitation medicine', unit:'Rehabilitation Medicine'},
    {k:['obgyn','ob-gyn','ob/gyn','ob gyn','ob and gyn'], e:'gynecology obstetrics', unit:'Gynecology & Obstetrics'},
    {k:['ent'], e:'otolaryngology head neck', unit:'Otolaryngology'},
    {k:['im','internal med','internal medicine'], e:'internal medicine', unit:'Medicine'},
    {k:['em','emerg med','emergency med','emergency medicine'], e:'emergency medicine', unit:'Emergency Medicine'},
    {k:['peds','paeds'], e:'pediatrics', unit:'Pediatrics'},
    {k:['heme/onc','hem/onc','hemeonc','hematology oncology'], e:'hematology oncology', unit:'Hematology / Oncology'},
    {k:['rad onc','radonc','radiation oncology'], e:'radiation oncology', unit:'Radiation Oncology'},
    {k:['ir','interventional rads','interventional radiology'], e:'interventional radiology', unit:'Radiology & Imaging'},
    {k:['rads'], e:'radiology', unit:'Radiology & Imaging'},
    {k:['gi'], e:'gastroenterology', unit:null},
    {k:['id','infectious disease'], e:'infectious disease', unit:null},
    {k:['cards','cv'], e:'cardiology', alt:['cardiovascular'], unit:null},
    {k:['neuro'], e:'neurology', unit:'Neurology'},
    {k:['derm'], e:'dermatology', unit:'Dermatology'},
    {k:['ortho','orthopedics','orthopaedics'], e:'orthopaedics', unit:'Orthopaedics'},
    {k:['uro'], e:'urology', unit:'Urology'},
    {k:['nephro'], e:'nephrology', unit:null},
    {k:['pulm','pulm/crit','pccm'], e:'pulmonary critical care', unit:null},
    // ICU = intensive care unit; the specialty is written "critical care" or "intensive care"
    {k:['icu','ccm'], e:'critical care', alt:['intensive care'], unit:null},
    {k:['psych'], e:'psychiatry', unit:'Psychiatry'},
    {k:['gen surg','general surgery'], e:'general surgery', unit:'Surgery'},
    {k:['anes','anesth'], e:'anesthesiology', unit:'Anesthesiology'},
    {k:['pt','physical therapy'], e:'physical therapy', unit:'Rehabilitation Medicine'},
    {k:['ot','occupational therapy'], e:'occupational therapy', unit:'Rehabilitation Medicine'},
    {k:['ms'], e:'multiple sclerosis', unit:null},
    {k:['ai'], e:'artificial intelligence', unit:null},
    {k:['ml'], e:'machine learning', unit:null},
    {k:['nlp'], e:'natural language processing', unit:null},
    {k:['cf'], e:'cystic fibrosis', unit:null},
    {k:['hsr'], e:'health services research', alt:['health systems research','health care delivery','healthcare delivery','outcomes research','implementation science'], unit:null},
    {k:['ped onc','peds onc','pediatric oncology'], e:'pediatric oncology', unit:'Pediatrics'},
    // R35: real short acronyms and -seq / cryo-EM terms (hyphen splitting used to drop "em" and break "seq")
    {k:['nk'], e:'natural killer', unit:null, acr2:true, tp:false},
    {k:['cryo-em','cryoem','cryo em'], e:'cryo electron microscopy', alt:['cryo-em','cryoem','cryo-electron microscopy','cryogenic electron microscopy'], unit:null, tp:false},
    {k:['scrna-seq','scrnaseq','scrna seq','snrna-seq','snrnaseq','snrna seq','single cell rna seq','single-cell rna-seq'], e:'single cell rna sequencing', alt:['single-cell rna sequencing','single cell rna-seq','single nucleus rna sequencing','single-nucleus rna sequencing','scrna-seq','scrnaseq','snrna-seq','snrnaseq'], unit:null, tp:false},
    {k:['rna-seq','rnaseq','rna seq'], e:'rna sequencing', alt:['rna-seq','rnaseq','transcriptome sequencing'], unit:null, tp:false},
    {k:['chip-seq','chipseq','chip seq'], e:'chromatin immunoprecipitation sequencing', alt:['chip-seq','chipseq'], unit:null, tp:false},
    {k:['atac-seq','atacseq','atac seq'], e:'chromatin accessibility', alt:['atac-seq','atacseq','assay for transposase-accessible chromatin'], unit:null, tp:false}
  ],
  phrases: [
    'gene editing',
    'genome editing'
  ],
  phraseAliases: {
    'gene editing': ['genome editing','crispr'],
    'genome editing': ['gene editing','crispr']
  },
  oneWaySynonyms: {
    cancer: ['leukemia','leukaemia','lymphoma','melanoma','sarcoma','adenocarcinoma'],
    // the diseases are mosquito work, but malaria is not dengue: typing one disease must not pull in the others
    mosquito: ['arbovirus','arboviral','malaria','dengue','zika','chikungunya']
  },
  synonyms: [
    ['cancer','tumor','tumour','carcinoma','neoplasm','malignancy'],
    ['leukemia','leukaemia'],
    ['glioblastoma','gbm','glioma','neurooncology'],
    ['tuberculosis','tb','mycobacterium','mycobacterial'],
    ['lupus','sle'],
    ['influenza','flu'],
    ['covid','covid19','sarscov2'],
    ['kidney','renal','nephrology'],
    ['heart','cardiac','cardiovascular','cardiology'],
    ['lung','pulmonary','respiratory'],
    ['child','children','pediatric','pediatrics'],
    ['mosquito','aedes','anopheles','anopheline','vector-borne','vector borne']
  ],
  shorthandWordStop: 'a an and at by for from in into of on or the to with'.split(/\s+/),
  ranking: {
    // D1: measured as the minimum strong-index document frequency among expanded terms for a concept.
    RAREST_DF_MEASURE: 'minStrongDf',
    RAREST_CONCEPT_MIN_CONCEPTS: 3,
    RAREST_CONCEPT_BOOST: 1000000,
    RARE_CONCEPT_DF_MAX: 120
  }
}
/* ==V95-TABLES-END== */
const V95 = {
  seq: 0,
  warned: false,
  vec: null,
  pipe: null
}
const KIND_SH = 'shorthand'
V95_TABLES.shorthand.forEach(row => {
  row.keys = row.k
  row.expansion = row.e
})
const v95EscRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/* fold/tokens owns INV-1 and INV-2: one normalizer and tokenizer for index, query, units, names and Directory. */
function fold(text){
  return String(text == null ? '' : text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2010-\u2015]/g, '-').replace(/\u0000/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim()
}
function stem(w){
  if(w.length <= 3){
    return w
  }
  let s = w
  if(/(ologists?|ological(ly)?|ologies|ology|ologic)$/.test(s)){
    return s.replace(/(ologists?|ological(ly)?|ologies|ology|ologic)$/,'olog')
  }
  if(/(iz|is)ations?$/.test(s)){
    return s.replace(/(iz|is)ations?$/,'iz')
  }
  if(/(iz|is)(ed|ing|es|e)?$/.test(s) && s.length > 5){
    return s.replace(/(iz|is)(ed|ing|es|e)?$/,'iz')
  }
  if(/ications?$/.test(s)){
    return s.replace(/ications?$/,'ic')
  }
  if(/ations?$/.test(s)){
    return s.replace(/ations?$/,'at')
  }
  if(/ical(ly)?$/.test(s)){
    return s.replace(/ical(ly)?$/,'ic')
  }
  if(/ies$/.test(s)){
    s = s.slice(0, -3) + 'y'
  }else if(/ing$/.test(s) && s.length > 5){
    s = s.slice(0, -3)
  }else if(/ed$/.test(s) && s.length > 4){
    s = s.slice(0, -2)
  }else if(/(sses|shes|ches|xes|zes)$/.test(s)){
    s = s.slice(0, -2)
  }else if(/s$/.test(s) && !/(ss|us|is|as|os)$/.test(s)){
    s = s.slice(0, -1)
  }
  if(/([bdfgklmnprt])\1$/.test(s)){
    s = s.slice(0, -1)
  }
  if(s.length > 4 && /e$/.test(s)){
    s = s.slice(0, -1)
  }
  return s
}
function rawTokens(text){
  return fold(text).split(/[^a-z0-9#.'+/-]+/).map(w => w.replace(/^\.+|\.+$/g, '').replace(/'s$/g, '')).filter(Boolean)
}
function tokens(text, queryMode){
  const input = rawTokens(text)
  const out = []
  const seen = new Set()
  const put = w => {
    if(w && w.length < 50 && !seen.has(w)){
      seen.add(w)
      out.push(w)
    }
  }
  const keepAlone = w => !(/^[a-z]$/.test(w) || /^[0-9]+(?:\.[0-9]+)?$/.test(w))
  const joinable = (a, b) => {
    if(!a || !b || STOP.has(a) || STOP.has(b)){
      return false
    }
    if(/^[a-z]$/.test(a) && /^[a-z]+$/.test(b)){
      return true
    }
    if(/^[a-z]+$/.test(a) && /^[a-z]$/.test(b)){
      return true
    }
    if(/^[a-z]+$/.test(a) && /^[0-9]+(?:\.[0-9]+)?$/.test(b)){
      return true
    }
    return false
  }
  for(let i = 0; i < input.length; i++){
    const w = input[i]
    if(/[/-]/.test(w)){
      const parts = w.split(/[/-]+/).filter(Boolean)
      put(w)
      parts.filter(keepAlone).forEach(put)
      put(parts.join(''))
      continue
    }
    const next = input[i + 1] || ''
    if(joinable(w, next)){
      put(w + ' ' + next)
      if(queryMode){
        i++
        continue
      }
      put(w + next)
    }
    if(keepAlone(w)){
      put(w)
    }
  }
  return out
}
const STOP = new Set(V95_TABLES.stop)
const QSTOP = new Set(V95_TABLES.qstop)
const SHORTHAND_WORD_STOP = new Set(V95_TABLES.shorthandWordStop)
const SYN = new Map()
V95_TABLES.synonyms.forEach(row => {
  const vals = [...new Set(row.map(stem))]
  vals.forEach(a => {
    if(!SYN.has(a)){
      SYN.set(a, new Set())
    }
    vals.forEach(b => {
      if(b !== a){
        SYN.get(a).add(b)
      }
    })
  })
})
const deptNameMap = new Map()
DEPTS.forEach((d, i) => {
  const key = fold(cleanUnit(d.n))
  if(!deptNameMap.has(key)){
    deptNameMap.set(key, [])
  }
  deptNameMap.get(key).push(i)
})
V95_TABLES.shorthand.forEach(row => {
  row.unitIds = row.unit ? deptNameMap.get(fold(row.unit)) || [] : []
  // a shorthand concept is answered by its spelled-out phrase(s); the acronym itself counts only from
  // 3 letters (2-letter keys such as ms/id/gi collide with degrees and ordinary words)
  row.phrases = [row.expansion, ...(row.alt || [])].map(fold)
  row.acronyms = row.keys.map(fold).filter(k => /^[a-z]{3,}$/.test(k) || (row.acr2 && /^[a-z]{2}$/.test(k)))
  row.terms = [...new Set([...row.acronyms, ...row.phrases.flatMap(ph => ph.split(/\s+/))].map(stem))]
  row.note = row.keys[0] + ' -> ' + row.expansion
  if(row.unit && !row.unitIds.length){
    throw new Error('V95 abbr unit not here: ' + row.unit)
  }
})
const NAME_WORDS = (() => {
  const s = new Set()
  PIS.forEach(p => {
    fold(p._n || p.n).split(/[\s.'-]+/).forEach(w => {
      if(w.length <= 2 && w){
        s.add(w)
      }
    })
  })
  return s
})()
function shorthandKey(s){
  return fold(s).replace(/\b([a-z])\s+([a-z])\b/g, '$1$2').replace(/\s+(and|n)\s+/g, '&').replace(/[\s&/+.-]+/g, '')
}
function shorthandPattern(sp){
  const parts = fold(sp).split(/\s*(?:and|[&/+.-])\s*|\s+/).filter(Boolean).map(v95EscRe)
  const joiner = '(?:\\s*(?:and|n|[&/+.-])\\s*|\\s+)'
  if(!parts.length){
    return null
  }
  if(parts.length === 1){
    return new RegExp('(^|[^a-z0-9])' + parts[0] + '(?=$|[^a-z0-9])', 'g')
  }
  return new RegExp('(^|[^a-z0-9])' + parts.join(joiner) + '(?=$|[^a-z0-9])', 'g')
}
function matchShorthand(norm){
  const hits = []
  let rest = norm
  const key = shorthandKey(norm)
  V95_TABLES.shorthand.forEach(row => {
    let hit = false
    const componentKeys = row.keys.filter(k => /^[a-z]+$/.test(fold(k)))
    if(componentKeys.some(k => new RegExp('[a-z0-9][/-]' + v95EscRe(k) + '\\b|\\b' + v95EscRe(k) + '[/-][a-z0-9]').test(norm))){
      return
    }
    row.keys.forEach(sp => {
      const rx = shorthandPattern(sp)
      if(rx && rx.test(norm)){
        hit = true
        rest = rest.replace(rx, ' ')
      }
    })
    if(!hit && row.keys.some(sp => key === shorthandKey(sp))){
      // the whole query is this shorthand in another spelling (P.M.&R., PM and R): nothing is left over
      hit = true
      rest = ''
    }
    if(hit){
      hits.push(row)
    }
  })
  return {hits, rest: fold(rest)}
}
/* planQuery owns INV-3 and INV-4: one plan, no hard filter from ordinary words, and no single-letter concepts. */
function planQuery(raw){
  const norm = fold(raw)
  const sh = matchShorthand(norm)
  const concepts = []
  const ignored = []
  const interp = []
  const phrases = []
  const unitIds = []
  sh.hits.forEach(row => {
    // each spelled-out phrase also counts when all of its content words are answered, exactly as if
    // the reader had typed it (so "ms" behaves like "multiple sclerosis", synonyms included).
    // A shorthand that names a unit (rad onc) is answered by unit membership or the phrase itself:
    // the unit's name is a proper name, so its words found apart do not answer it.
    const wordSets = row.unitIds.length ? [] : row.phrases
      .map(ph => ph.split(/\s+/).filter(w => w && !SHORTHAND_WORD_STOP.has(w)).map(w => ({label: w, terms: expandTerms([w]), phrase: null, kind: 'topic'})))
      .filter(set => set.some(c => c.terms.some(t => strongDf(t) <= V95_CONST.SHORTHAND_ANCHOR_MAX_DF)))
      .filter(set => set.length && set.every(c => c.terms.length))
    concepts.push({label: row.expansion, terms: row.terms, phrase: row.expansion, phrases: row.phrases, acronyms: row.acronyms, wordSets, kind: KIND_SH})
    row.phrases.forEach(ph => phrases.push(ph))
    unitIds.push(...row.unitIds)
    interp.push(row.note)
  })
  let rest = sh.rest
  // a quoted phrase is one concept answered by the phrase itself under the evidence rule
  // (own fields, or >= 3 titles, or >= 2 titles that are >= 10%), never by its words found apart
  rest = rest.replace(/"([^"]+)"/g, (m, p) => {
    const ph = fold(p)
    if(ph.length <= 3){
      return ' '
    }
    if(!ph.includes(' ')){
      return ' ' + ph + ' '
    }
    phrases.push(ph)
    if(concepts.length < V95_CONST.MAX_CONCEPTS){
      const terms = [...new Set(ph.split(/\s+/).flatMap(w => expandTerms([w])))]
      const wordSets = [ph.split(/\s+/)
        .filter(w => w && !SHORTHAND_WORD_STOP.has(w))
        .map(w => ({label: w, terms: expandTerms([w]), phrase: null, kind: 'topic'}))
        .filter(c => c.terms.length)]
        .filter(set => set.length)
      concepts.push({label: '"' + ph + '"', terms, phrase: ph, phrases: [ph], acronyms: [], wordSets, kind: 'phrase'})
    }
    return ' '
  })
  const commaPhrases = String(raw || '').includes(',') ? rest.split(',').map(fold).filter(x => x && x.split(/\s+/).length >= 2) : []
  commaPhrases.slice(0, 8).forEach(ph => phrases.push(ph))
  buildIndex()
  const seen = new Set()
  const pending = queryUnits(rest)
  while(pending.length){
    const unit = pending.shift()
    const label = unit.label
    if(/^[0-9]+(?:\.[0-9]+)?$/.test(label) || label.length === 1){
      ignored.push(label)
      continue
    }
    if(label.length === 2 && !NAME_WORDS.has(label)){
      ignored.push(label)
      continue
    }
    if(label.length === 2){
      // INV-4: a 2-letter word that is a surname is answerable by the name field or by topic evidence
      if(!seen.has(label)){
        seen.add(label)
        concepts.push({label, terms: [stem(label)], phrase: null, kind: 'name'})
        interp.push('name: "' + label + '"')
      }
      continue
    }
    let termList = expandTerms(unit.forms)
    if(unit.kind === 'phrase' && unit.parts.length > 1){
      termList = [...new Set(unit.parts.flatMap(w => expandTerms([w])))]
    }
    if(!termList.length && unit.parts.length > 1){
      // the pair or compound is not in the index: fall back to its parts and say so
      interp.push('"' + label + '" not found as written; searched its parts')
      pending.unshift(...unit.parts.map(p => ({label: p, forms: [p], parts: [p]})))
      continue
    }
    if(!termList.length){
      ignored.push(label)
      continue
    }
    const key = termList.slice().sort().join(',')
    if(seen.has(key)){
      continue
    }
    if(concepts.length >= V95_CONST.MAX_CONCEPTS){
      interp.push('word limit reached, not searched: "' + label + '"')
      continue
    }
    seen.add(key)
    if(unit.kind === 'phrase'){
      const wordSet = unit.parts
        .filter(w => w && !SHORTHAND_WORD_STOP.has(w))
        .map(w => ({label: w, terms: expandTerms([w]), phrase: null, kind: 'topic'}))
        .filter(c => c.terms.length)
      const phraseList = tablePhraseExpansions(label)
      concepts.push({label, terms: termList, phrase: label, phrases: phraseList, acronyms: [], wordSets: wordSet.length ? [wordSet] : [], kind: 'phrase', strictPhrase: true})
      phraseList.forEach(ph => phrases.push(ph))
    }else{
      concepts.push({label, terms: termList, phrase: unit.parts.length > 1 ? label : null, kind: 'topic'})
    }
  }
  if(ignored.length){
    interp.push('ignored: "' + [...new Set(ignored)].join(' ') + '"')
  }
  const plan = {
    raw: String(raw || '').trim(),
    norm,
    concepts,
    unitIds: [...new Set(unitIds)],
    phrases: [...new Set(phrases.filter(p => p.length > 3))],
    ignored: [...new Set(ignored)],
    interp: [...new Set(interp)]
  }
  return plan
}
function parseQuery(raw){
  return planQuery(raw)
}
function tablePhraseExpansions(label){
  const key = fold(label)
  const out = new Set([key])
  const aliases = Object.prototype.hasOwnProperty.call(V95_TABLES.phraseAliases, key) ? V95_TABLES.phraseAliases[key] : []
  aliases.forEach(ph => out.add(fold(ph)))
  V95_TABLES.shorthand.forEach(row => {
    if((row.phrases || []).includes(key)){
      row.phrases.forEach(ph => out.add(ph))
    }
  })
  return [...out]
}
/* queryUnits owns the query side of INV-2. Each unit is one idea with the surface forms that the
   index stores for it (the index side is tokens(text) above, which stores the same forms):
   - a hyphen/slash compound (t-cell, il-6, covid-19) -> its own spelling and the joined form
   - a word followed by a single letter or a number, or a single letter followed by a word
     (hepatitis b, type 2, il 6, t cell) -> the spaced pair and the joined form
   - any other word -> itself
   A pair is never answered by its first word alone, so "hepatitis b" and "hepatitis c" differ.
   Only the query is length-capped (MAX_QUERY_TOKENS). Records are always indexed in full. */
function queryUnits(text){
  const input = rawTokens(text).slice(0, V95_CONST.MAX_QUERY_TOKENS)
  const units = []
  const letterOrNumber = s => /^[a-z]$/.test(s) || /^[0-9]+(?:\.[0-9]+)?$/.test(s)
  const tablePhrases = (() => {
    if(queryUnits.tablePhrases){
      return queryUnits.tablePhrases
    }
    const out = new Set()
    V95_TABLES.shorthand.forEach(row => (row.phrases || []).forEach(ph => {
      if(ph && ph.includes(' ') && row.tp !== false){
        out.add(ph)
      }
    }))
    const extraPhrases = V95_TABLES.phrases || []
    extraPhrases.forEach(ph => out.add(fold(ph)))
    SYN.forEach((vals, key) => {
      vals.forEach(v => {
        const pair = [key, v].sort().join(' ')
        if(pair.includes(' ')){
          out.add(pair)
        }
      })
    })
    queryUnits.tablePhrases = out
    return out
  })()
  // INV-2: words that spell a synonym-table term once joined (sars cov 2, sars-cov2, covid 19)
  // are that one idea, however they were spaced or hyphenated. Longest span wins.
  const tableSpan = i => {
    const longest = Math.min(4, input.length - i)
    for(let n = longest; n >= 1; n--){
      const joined = input.slice(i, i + n).join('').replace(/[/-]+/g, '')
      const phrase = input.slice(i, i + n).join(' ')
      const spaced = n > 1 || /[/-]/.test(input[i])
      if(spaced && tablePhrases.has(phrase)){
        return {n, kind: 'phrase'}
      }
      if(spaced && SYN.has(stem(joined))){
        return {n, kind: 'topic'}
      }
    }
    return 0
  }
  for(let i = 0; i < input.length; i++){
    const w = input[i]
    const span = tableSpan(i)
    if(span){
      const ws = input.slice(i, i + span.n)
      const parts = ws.flatMap(x => x.split(/[/-]+/)).filter(Boolean)
      units.push({label: ws.join(' '), forms: [ws.join(' '), parts.join(''), parts.join(' ')], parts, kind: span.kind})
      i += span.n - 1
      continue
    }
    if(STOP.has(w) || QSTOP.has(w)){
      continue
    }
    if(/[/-]/.test(w)){
      const parts = w.split(/[/-]+/).filter(Boolean)
      if(parts.some(letterOrNumber)){
        // t-cell, il-6, covid-19: one idea, written hyphenated, joined or spaced
        units.push({label: w, forms: [w, parts.join(''), parts.join(' ')], parts})
      }else{
        // breast-cancer, neuro-oncology: ordinary words joined by a hyphen
        parts.forEach(p => units.push({label: p, forms: [p], parts: [p]}))
      }
      continue
    }
    const next = input[i + 1] || ''
    const pairs = /^[a-z]+$/.test(w) && next && ((letterOrNumber(next) && !letterOrNumber(w)) || (/^[a-z]$/.test(w) && /^[a-z]{2,}$/.test(next)))
    if(pairs){
      units.push({label: w + ' ' + next, forms: [w + ' ' + next, w + next], parts: [w, next]})
      i++
      continue
    }
    units.push({label: w, forms: [w], parts: [w]})
  }
  return units
}
const IDX = {
  built: false,
  at: 0,
  map: new Map(),
  strong: new Map(),
  paper: new Map(),
  name: new Map(),
  terms: [],
  del: new Map(),
  len: new Float64Array(PIS.length),
  avg: 1,
  N: PIS.length
}
const _docTerms = new Map()
function addMap(m, t, id, v){
  let e = m.get(t)
  if(!e){
    e = {ids: [], ws: [], set: new Set()}
    m.set(t, e)
  }
  e.ids.push(id)
  e.ws.push(v)
  e.set.add(id)
}
function deletionKeys(term){
  const out = []
  for(let i = 0; i < term.length; i++){
    out.push(term.slice(0, i) + term.slice(i + 1))
  }
  return out
}
function indexToken(txt, w, kind, id, local){
  for(const raw of tokens(txt)){
    const t = stem(raw)
    local.set(t, (local.get(t) || 0) + w)
    if(kind === 'strong'){
      addMap(IDX.strong, t, id, 1)
    }
    if(kind === 'name'){
      addMap(IDX.name, t, id, 1)
      addMap(IDX.strong, t, id, 1)
    }
  }
}
const P_W_FILTER_COUNTS = {kept:0, dropped:0}
function visibleFacultyWords(p){
  // Invariant: description-based relevance comes only from text the user can see in Faculty View.
  const papers = (p.p || []).map(x => x[0] || '').join(' ')
  const parts = [
    p.n,
    (p.units || []).map(u => u.n).join(' '),
    (p.instKeys || []).join(' '),
    [].concat(p.t || [], p.k || []).join(' '),
    (p.gn || []).join(' '),
    papers,
    facultyDesc(p)
  ]
  const words = String(parts.join(' ')).toLowerCase().match(/[a-z]+/g) || []
  return new Set(words)
}
function visibleHasVocabTerm(term, visibleWords){
  const words = String(term || '').toLowerCase().match(/[a-z]+/g) || []
  return words.length && words.every(word => visibleWords.has(word))
}
function indexDoc(id){
  const p = PIS[id]
  const local = _docTerms
  local.clear()
  indexToken(p.n, 3.2, 'name', id, local)
  indexToken(p.units.map(u => u.n).join(' ') + ' ' + p.instKeys.join(' '), 2.4, 'strong', id, local)
  indexToken([].concat(p.t || [], p.k || []).join(' '), 3.6, 'strong', id, local)
  indexToken(facultyDesc(p), 1.15, 'strong', id, local)
  indexToken((p.gn || []).join(' '), 1.45, 'strong', id, local)
  const papers = p.p || []
  papers.forEach(x => {
    const seen = new Set(tokens(x[0] || '').map(stem))
    seen.forEach(t => addMap(IDX.paper, t, id, 1))
    indexToken(x[0] || '', V95_CONST.PAPER_CAP, 'paper', id, local)
  })
  const wv = p.w || []
  if(wv.length){
    let top = 0
    for(let i = 1; i < wv.length; i += 2){
      top = Math.max(top, wv[i])
    }
    const visibleWords = visibleFacultyWords(p)
    for(let i = 0; i < wv.length; i += 2){
      const term = VOCAB[wv[i]]
      if(term && visibleHasVocabTerm(term, visibleWords)){
        P_W_FILTER_COUNTS.kept++
        indexToken(term, 0.7 + 1.3 * (wv[i + 1] / (top || 1)), 'paper', id, local)
      } else {
        P_W_FILTER_COUNTS.dropped++
      }
    }
  }
  let L = 0
  local.forEach((v, t) => {
    L += v
    addMap(IDX.map, t, id, v)
  })
  IDX.len[id] = L || 1
}
function v103R14InitFinishIndex(){
  if(IDX.finish){
    return
  }
  IDX.finish = {phase: 'avg', i: 0, total: 0, terms: null}
}
function v103R14PublishIndex(){
  IDX.built = true
  const f = indexReady
  indexReady = null
  if(f){
    f()
  }
}
function v103R14FinishIndexStep(deadline){
  v103R14InitFinishIndex()
  const st = IDX.finish
  while(performance.now() < deadline && !IDX.built){
    if(st.phase === 'avg'){
      while(st.i < IDX.N && performance.now() < deadline){
        st.total += IDX.len[st.i++]
      }
      if(st.i < IDX.N) return false
      IDX.avg = st.total / IDX.N || 1
      st.terms = [...IDX.map.keys()].sort()
      st.i = 0
      st.phase = 'deletions'
    }else if(st.phase === 'deletions'){
      while(st.i < st.terms.length && performance.now() < deadline){
        const t = st.terms[st.i++]
        if(t.length >= 5 && t.length <= V95_CONST.TYPO_MAX_LEN){
          deletionKeys(t).forEach(k => {
            if(!IDX.del.has(k)){
              IDX.del.set(k, new Set())
            }
            IDX.del.get(k).add(t)
          })
        }
      }
      if(st.i < st.terms.length) return false
      IDX.terms = st.terms
      st.i = 0
      st.phase = 'haystacks'
    }else{
      while(st.i < IDX.N && performance.now() < deadline){
        phraseHay(st.i)
        strongHay(st.i)
        titleStems(st.i)
        st.i++
      }
      if(st.i < IDX.N) return false
      v103R14PublishIndex()
    }
  }
  return IDX.built
}
function finishIndex(){
  while(!IDX.built){
    v103R14FinishIndexStep(Infinity)
  }
}
function buildIndex(){
  if(IDX.built){
    return IDX
  }
  while(IDX.at < IDX.N){
    indexDoc(IDX.at++)
  }
  finishIndex()
  return IDX
}
var indexReady = null
var v103R14WarmQueued = false
function v103R14PostTask(fn){
  if(window.scheduler && scheduler.postTask){
    scheduler.postTask(fn, {priority: 'background'})
  }else if(window.MessageChannel){
    const ch = new MessageChannel()
    ch.port1.onmessage = fn
    ch.port2.postMessage(0)
  }else{
    setTimeout(fn, 0)
  }
}
function startWarmIndex(){
  if(IDX.built || v103R14WarmQueued){
    return
  }
  v103R14WarmQueued = true
  v103R14PostTask(() => {
    v103R14WarmQueued = false
    if(IDX.built){
      return
    }
    const deadline = performance.now() + 7
    while(IDX.at < IDX.N && performance.now() < deadline){
      indexDoc(IDX.at++)
    }
    if(IDX.at >= IDX.N){
      v103R14FinishIndexStep(deadline)
    }
    if(!IDX.built){
      startWarmIndex()
    }
  })
}
function v103R14AfterFirstPaint(fn){
  if(document.hidden){
    setTimeout(fn, 0)
    return
  }
  requestAnimationFrame(() => requestAnimationFrame(fn))
}
v103R14AfterFirstPaint(startWarmIndex)
function editDistanceOne(a, b){
  if(Math.abs(a.length - b.length) > 1){
    return false
  }
  let i = 0
  let j = 0
  let e = 0
  while(i < a.length && j < b.length){
    if(a[i] === b[j]){
      i++
      j++
      continue
    }
    e++
    if(e > 1){
      return false
    }
    if(a.length === b.length){
      i++
      j++
    }else if(a.length > b.length){
      i++
    }else{
      j++
    }
  }
  return e + (a.length - i) + (b.length - j) <= 1
}
function editDistanceAtMostTwo(a, b){
  const m = a.length
  const n = b.length
  if(Math.abs(m - n) > 2){
    return false
  }
  let prev = new Array(n + 1)
  let cur = new Array(n + 1)
  for(let j = 0; j <= n; j++){
    prev[j] = j
  }
  for(let i = 1; i <= m; i++){
    cur[0] = i
    let rowMin = cur[0]
    for(let j = 1; j <= n; j++){
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      rowMin = Math.min(rowMin, cur[j])
    }
    if(rowMin > 2){
      return false
    }
    const tmp = prev
    prev = cur
    cur = tmp
  }
  return prev[n] <= 2
}
/* one adjacent transposition (heptaic -> hepatic) counts as a single edit */
function isTransposition(a, b){
  if(a.length !== b.length){
    return false
  }
  const diff = []
  for(let i = 0; i < a.length; i++){
    if(a[i] !== b[i]){
      diff.push(i)
    }
  }
  return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]
}
/* nearTerms: index terms within one edit of a misspelled word (two edits from length 8).
   Candidates come only from the deletion map, never from a scan of all terms:
   - a term whose own deletion equals the typo (the typo dropped a letter)
   - the typo minus one letter being a term (the typo added a letter)
   - a shared deletion (a substitution or transposition) */
function nearTerms(base){
  if(base.length < 5 || base.length > V95_CONST.TYPO_MAX_LEN + 1){
    return []
  }
  const allowTwo = base.length >= V95_CONST.TYPO_TWO_EDITS_FROM
  const cands = new Set()
  const exactDeleted = IDX.del.get(base)
  if(exactDeleted){
    exactDeleted.forEach(t => cands.add(t))
  }
  deletionKeys(base).forEach(k => {
    if(IDX.map.has(k)){
      cands.add(k)
    }
    const row = IDX.del.get(k)
    if(row){
      row.forEach(t => cands.add(t))
    }
  })
  const out = []
  cands.forEach(t => {
    if(t[0] !== base[0] || t === base){
      return
    }
    if(editDistanceOne(base, t) || isTransposition(base, t) || (allowTwo && editDistanceAtMostTwo(base, t))){
      out.push(t)
    }
  })
  return out.slice(0, V95_CONST.TYPO_MAX_CANDIDATES)
}
/* expandTerms: the index terms that answer one query unit.
   Its own forms first, then true synonyms. Typo widening runs only when no form of the unit is an
   index term (a correctly spelled word is never widened) and never for pairs or compounds. */
function expandTerms(forms){
  buildIndex()
  const out = new Set()
  const bases = [...new Set((Array.isArray(forms) ? forms : [forms]).map(f => stem(fold(f))))]
  bases.forEach(base => {
    if(IDX.map.has(base)){
      out.add(base)
    }
    const syns = SYN.get(base)
    if(syns){
      syns.forEach(s => {
        if(IDX.map.has(s)){
          out.add(s)
        }
      })
    }
    const oneWay = Object.prototype.hasOwnProperty.call(V95_TABLES.oneWaySynonyms, base) ? V95_TABLES.oneWaySynonyms[base] : []
    oneWay.map(s => stem(fold(s))).forEach(s => {
      if(IDX.map.has(s)){
        out.add(s)
      }
    })
  })
  const single = bases.length === 1 && /^[a-z]+$/.test(bases[0])
  if(!out.size && single){
    nearTerms(bases[0]).forEach(t => out.add(t))
  }
  if(single){
    prefixTerms(bases[0]).forEach(t => out.add(t))
  }
  return [...out]
}
function strongDf(term){
  const e = IDX.strong.get(term)
  return e ? e.set.size : 0
}
/* A typed stem such as "cardio" reaches the words it begins (cardiology, cardiovascular) when the
   stem itself is rare in the index (fewer than PREFIX_RARE_DF records), i.e. it looks like a truncation
   rather than a word. The most frequent completions win. Hyphen compounds are skipped. */
function prefixTerms(base){
  if(base.length < V95_CONST.PREFIX_MIN_LEN){
    return []
  }
  const own = IDX.map.get(base)
  const ownDf = own ? own.ids.length : 0
  let lo = 0
  let hi = IDX.terms.length
  while(lo < hi){
    const mid = (lo + hi) >> 1
    if(IDX.terms[mid] < base){
      lo = mid + 1
    }else{
      hi = mid
    }
  }
  const found = []
  // terms are sorted, so the completions of base form one run starting at lo
  for(let i = lo; i < IDX.terms.length; i++){
    const t = IDX.terms[i]
    if(!t.startsWith(base)){
      break
    }
    if(t !== base && /^[a-z]+$/.test(t)){
      found.push([t, IDX.map.get(t).ids.length])
    }
  }
  found.sort((a, b) => b[1] - a[1])
  const topDf = found.length ? found[0][1] : 0
  // a common stem is still a truncation when a completion dominates it ("cardio" occurs mostly
  // inside compounds such as cardio-oncology, while cardiology is far more frequent)
  if(ownDf >= V95_CONST.PREFIX_RARE_DF && topDf < ownDf * V95_CONST.PREFIX_DOMINANCE){
    return []
  }
  return found.slice(0, V95_CONST.TYPO_MAX_CANDIDATES).map(x => x[0])
}
const PHRASE_HAY_CACHE = new Array(PIS.length)
const STRONG_HAY_CACHE = new Array(PIS.length)
const TITLE_STEM_CACHE = new Map()
function phraseHay(id){
  if(PHRASE_HAY_CACHE[id]){
    return PHRASE_HAY_CACHE[id]
  }
  PHRASE_HAY_CACHE[id] = fold(PIS[id]._s + ' ' + (PIS[id].p || []).map(x => x[0]).join(' '))
  return PHRASE_HAY_CACHE[id]
}
function strongHay(id){
  if(STRONG_HAY_CACHE[id]){
    return STRONG_HAY_CACHE[id]
  }
  const p = PIS[id]
  STRONG_HAY_CACHE[id] = fold([p.n, p.units.map(u => u.n).join(' '), [].concat(p.t || [], p.k || []).join(' '), facultyDesc(p), (p.gn || []).join(' ')].join(' '))
  return STRONG_HAY_CACHE[id]
}
function titleStems(id){
  if(TITLE_STEM_CACHE.has(id)){
    return TITLE_STEM_CACHE.get(id)
  }
  const rows = (PIS[id].p || []).map(x => new Set(tokens(x[0] || '').map(stem)))
  TITLE_STEM_CACHE.set(id, rows)
  return rows
}
function titleCount(id, terms){
  let n = 0
  for(const st of titleStems(id)){
    if(terms.some(t => st.has(t))){
      n++
    }
  }
  return n
}
function termHit(m, id, terms){
  return terms.some(t => {
    const e = m.get(t)
    return e && e.set.has(id)
  })
}
const TITLE_FOLD_CACHE = new Map()
function foldedTitles(id){
  if(!TITLE_FOLD_CACHE.has(id)){
    TITLE_FOLD_CACHE.set(id, (PIS[id].p || []).map(x => fold(x[0] || '')))
  }
  return TITLE_FOLD_CACHE.get(id)
}
/* A spelled-out phrase as a pattern. It starts at a word boundary ("urology" is not inside
   "neurology"). Each word may take an inflectional ending: keep all but at most two letters
   and allow at most four letters after the kept stem, so endings inflect instead of replacing
   the word. Words may be separated by spaces or hyphens. */
function phraseRx(ph){
  const words = fold(ph).split(/\s+/).filter(Boolean).map(w => {
    const drop = w.length > 6 ? V95_CONST.PHRASE_STEM_DROP_MAX : 0
    const stemText = w.slice(0, w.length - drop)
    return v95EscRe(stemText) + '[a-z]{0,' + V95_CONST.PHRASE_ENDING_MAX + '}'
  })
  return new RegExp('(^|[^a-z0-9])' + words.join('[\\s-]+'))
}
/* answers/tier/score own INV-6 and INV-7: one evidence rule, one tier rule, one ranking.
   Evidence = the record's own fields, or >= 3 paper titles, or >= 2 titles that are >= 10% of them.
   A shorthand concept is answered by its spelled-out phrase (or a 3+ letter acronym) under that rule,
   never by one word of the expansion. */
function answers(id, concept){
  if(concept.kind === KIND_SH || concept.kind === 'phrase'){
    const rxs = concept.phraseRxs || (concept.phraseRxs = concept.phrases.map(phraseRx))
    if(rxs.some(rx => rx.test(strongHay(id)))){
      return true
    }
    if(termHit(IDX.strong, id, concept.acronyms.map(stem))){
      return true
    }
    const titles = foldedTitles(id)
    const hits = titles.filter(t => rxs.some(rx => rx.test(t))).length
    if(hits >= 3 || (hits >= 2 && hits / Math.max(1, titles.length) >= 0.10)){
      return true
    }
    // shorthand expansion words answer only when every content word is present under the evidence rule
    return !concept.strictPhrase && concept.wordSets.some(set => set.every(c => answers(id, c)))
  }
  if(concept.kind === 'name' && termHit(IDX.name, id, concept.terms)){
    return true
  }
  if(termHit(IDX.strong, id, concept.terms)){
    return true
  }
  const tc = titleCount(id, concept.terms)
  const total = (PIS[id].p || []).length || 1
  return tc >= 3 || (tc >= 2 && tc / total >= 0.10)
}
function unitMatchLevel(id, unitIds){
  if(!unitIds || !unitIds.length){
    return 0
  }
  const names = new Set(unitIds.map(d => fold(cleanUnit(DEPTS[d].n))))
  if((PIS[id].units || []).some(u => names.has(fold(cleanUnit(u.n))))){
    return 2
  }
  if((PIS[id].d || []).some(d => unitIds.includes(d))){
    return 1
  }
  return 0
}
function tier(id, plan, answered){
  if(unitMatchLevel(id, plan.unitIds)){
    return 'strong'
  }
  const n = plan.concepts.length
  if(!n){
    return 'weak'
  }
  return answered >= needOf(n) ? 'strong' : 'weak'
}
/* How many of n concepts a strong record must answer: all of one or two, all but one of more. */
function needOf(n){
  return n <= 2 ? n : n - 1
}
function label(result){
  if(result.semanticRelated){
    return 'related by meaning'
  }
  if(result.tier === 'strong'){
    return 'strong'
  }
  return 'weaker'
}
function retrieve(plan, allow){
  const ids = new Set()
  plan.concepts.forEach(c => {
    // a phrase or shorthand may be answered by its words (synonyms included), so they retrieve too
    const wordTerms = (c.wordSets || []).flat().flatMap(w => w.terms)
    new Set([...c.terms, ...wordTerms]).forEach(t => {
      const e = IDX.map.get(t)
      if(e){
        e.ids.forEach(id => {
          if(!allow || allow[id]){
            ids.add(id)
          }
        })
      }
    })
  })
  if(plan.unitIds.length){
    for(let id = 0; id < PIS.length; id++){
      if((!allow || allow[id]) && unitMatchLevel(id, plan.unitIds)){
        ids.add(id)
      }
    }
  }
  return ids
}
function scoreRecord(id, plan){
  const N = IDX.N
  let score = 0
  let covered = 0
  let bits = 0
  let exactStrong = 0
  const bm = []
  const own = []
  plan.concepts.forEach((c, ci) => {
    let any = false
    const before = score
    c.terms.forEach(t => {
      const e = IDX.map.get(t)
      if(!e || !e.set.has(id)){
        return
      }
      const df = e.ids.length
      const pos = e.ids.indexOf(id)
      const tf0 = pos >= 0 ? e.ws[pos] : 1
      const tf = Math.min(tf0, 2.2)
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
      const norm = tf * (V95_CONST.BM25_K1 + 1) / (tf + V95_CONST.BM25_K1 * (1 - V95_CONST.BM25_B + V95_CONST.BM25_B * IDX.len[id] / IDX.avg))
      score += idf * norm
      any = true
    })
    if(any){
      covered++
      if(ci < 32){
        bits |= 1 << ci
      }
    }
    bm.push(score - before)
    own.push(termHit(IDX.strong, id, c.terms))
    if(own[ci]){
      exactStrong++
    }
  })
  let phraseHit = 0
  let strongPhrase = 0
  const hay = phraseHay(id)
  const shay = strongHay(id)
  plan.phrases.forEach(ph => {
    if(hay.includes(ph)){
      phraseHit++
    }
    if(shay.includes(ph)){
      strongPhrase++
    }
  })
  score *= Math.pow(0.45 + 0.55 * Math.min(1, covered / Math.max(1, plan.concepts.length)), 1.7)
  score += exactStrong * V95_CONST.EXACT_STRONG_BOOST
  score += phraseHit * V95_CONST.PHRASE_BOOST
  score += strongPhrase * V95_CONST.PHRASE_BOOST
  const level = unitMatchLevel(id, plan.unitIds)
  if(level){
    score += level === 2 ? V95_CONST.UNIT_BOOST : V95_CONST.UNIT_SOFT_BOOST
  }
  score *= sureMultiplier(PIS[id])
  score += Math.min(1.1, Math.log10((PIS[id].m || 0) + 1) * 0.16)
  score += Math.min(0.45, (PIS[id].p || []).length * 0.05)
  const phr = plan.phrases.length ? (strongPhrase + 0.6 * Math.max(0, phraseHit - strongPhrase)) / plan.phrases.length : 0
  return {score, bits, bm, own, phr, level}
}
/* Relevance in [0, 1] (shown as the match number). Every concept weighs the same, so a unit
   or shorthand that all candidates share cannot drown the other words of the query.
   Per concept: evidence (own field 1, evidence rule 0.8, any mention 0.3) and BM25 scaled to the best candidate. */
function relevance(x, plan, maxBm){
  const n = plan.concepts.length
  let rel = 0
  plan.concepts.forEach((c, ci) => {
    const bm = x.s.bm[ci]
    const ev = x.s.own[ci] ? 1 : x.ans[ci] ? 0.8 : bm > 0 ? 0.3 : 0
    rel += 0.6 * ev + 0.4 * Math.min(1, bm / maxBm[ci])
  })
  rel = n ? rel / n : (x.member === 2 ? 1 : x.member ? 0.9 : 0.3)
  if(plan.phrases.length){
    rel = 0.85 * rel + 0.15 * x.s.phr
  }
  const p = PIS[x.id]
  rel += 0.04 * Math.min(1, Math.max(0, sureMultiplier(p) - 1) / 0.29)
  rel += 0.01 * Math.min(1, Math.log10((p.m || 0) + 1) / 7) + 0.01 * Math.min(1, (p.p || []).length / 9)
  return rel
}
/* Sort key inside a tier: unit members (exact unit first), then concepts answered, then relevance. */
function rankKey(member, answered, rel){
  return member * 1e5 + answered * 1e3 + 100 * rel
}
function conceptDf(concept){
  const dfs = (concept.terms || []).map(t => {
    const e = IDX.strong.get(t) || IDX.map.get(t)
    return e ? e.ids.length : Infinity
  }).filter(Number.isFinite)
  return dfs.length ? Math.min(...dfs) : Infinity
}
function rarestConceptIndex(plan){
  if(!plan || !plan.concepts || plan.concepts.length < V95_TABLES.ranking.RAREST_CONCEPT_MIN_CONCEPTS){
    return -1
  }
  let best = -1
  let bestDf = Infinity
  plan.concepts.forEach((c, i) => {
    const df = conceptDf(c)
    if(df < bestDf){
      bestDf = df
      best = i
    }
  })
  return best
}
function rareConceptIndexes(plan){
  if(!plan || !plan.concepts || plan.concepts.length < V95_TABLES.ranking.RAREST_CONCEPT_MIN_CONCEPTS){
    return []
  }
  return plan.concepts
    .map((c, i) => ({i, df: conceptDf(c)}))
    .filter(x => Number.isFinite(x.df) && x.df <= V95_TABLES.ranking.RARE_CONCEPT_DF_MAX)
    .map(x => x.i)
}
function emptyResults(plan){
  const out = []
  out._concepts = []
  out._strong = []
  out._weak = []
  out._interp = plan && plan.interp ? plan.interp : []
  return out
}
function decorateResults(out, plan){
  out.sort((a, b) => (a.tier === b.tier ? 0 : (a.tier === 'strong' ? -1 : 1)) || b.sc - a.sc || PIS[a.id].n.localeCompare(PIS[b.id].n))
  out._concepts = plan.concepts
  out._strong = out.filter(r => r.tier === 'strong')
  out._weak = out.filter(r => r.tier !== 'strong')
  out._interp = plan.interp || []
  return out
}
function searchAll(plan, allow){
  buildIndex()
  if(!plan.concepts.length && !plan.unitIds.length && !plan.phrases.length){
    return emptyResults(plan)
  }
  const ids = retrieve(plan, allow)
  const rows = []
  ids.forEach(id => {
    const ans = plan.concepts.map(c => answers(id, c))
    const answered = ans.filter(Boolean).length
    const s = scoreRecord(id, plan)
    const member = s.level
    if(s.score <= 0 && !member){
      return
    }
    rows.push({id, s, ans, answered, member})
  })
  const maxBm = plan.concepts.map((c, ci) => rows.reduce((m, x) => Math.max(m, x.s.bm[ci]), 1e-9))
  const rareCi = rarestConceptIndex(plan)
  const rareCis = rareConceptIndexes(plan)
  const out = rows.map(x => {
    const rel = relevance(x, plan, maxBm)
    const tr = tier(x.id, plan, x.answered)
    const rareHits = tr === 'strong' ? rareCis.filter(ci => x.ans[ci]).length : 0
    const rareBoost = tr === 'strong' && rareCi >= 0 && x.ans[rareCi] ? V95_TABLES.ranking.RAREST_CONCEPT_BOOST : 0
    const rareStackBoost = rareHits * V95_TABLES.ranking.RAREST_CONCEPT_BOOST
    return {id: x.id, sc: rankKey(x.member, x.answered, rel) + rareBoost + rareStackBoost, rel, bits: x.s.bits, tier: tr, answered: x.answered, unit: x.member}
  })
  return decorateResults(out, plan)
}
function keywordErrorResults(plan, err){
  const out = emptyResults(plan)
  out._error = err && err.message ? err.message : String(err || 'keyword search unavailable')
  return out
}

//@endregion j32-L7028
//@region j32-L8344
/* (record, index) -> does this record satisfy one shorthand row? */
function v95DirShorthandTest(row){
  const units = new Set(row.unitIds)
  const unitNames = new Set(row.unitIds.map(d => fold(cleanUnit(DEPTS[d].n))))
  const phrases = row.phrases.map(phraseRx)
  const words = row.keys.map(k => new RegExp('(^|[^a-z0-9])' + v95EscRe(fold(k)) + '($|[^a-z0-9])'))
  return (p, i) => (p.d || []).some(d => units.has(d)) ||
    (p.units || []).some(u => unitNames.has(fold(cleanUnit(u.n)))) ||
    phrases.some(rx => rx.test(dirText(i))) ||
    words.some(rx => rx.test(dirText(i)))
}
function v95UnitFilter(text){
  let t = fold(String(text || '').replace(/\s*[-\u2010-\u2015].*$/, ''))
  const q = parseQuery(t)
  if(q.unitIds.length){
    t = fold(cleanUnit(DEPTS[q.unitIds[0]].n))
  }else if(q.concepts.length && q.concepts[0].kind === KIND_SH){
    t = q.concepts[0].label
  }
  t = t.replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if(!t){
    return null
  }
  const insts = INSTS.map((x, i) => i).filter(i => {
    const k = fold(INSTS[i].k)
    const l = fold(INSTS[i].label)
    return k === t || l === t || l.includes(t) || (t.length > 2 && k.includes(t))
  })
  const depts = DEPTS.map((d, i) => i).filter(i => fold(cleanUnit(DEPTS[i].n)).includes(t))
  if(!insts.length && !depts.length){
    return {miss: true, label: String(text).trim()}
  }
  const iset = new Set(insts)
  const dset = new Set(depts)
  return {
    miss: false,
    label: insts.length ? INSTS[insts[0]].label : cleanUnit(DEPTS[depts[0]].n),
    test: p => (p.i || []).some(i => iset.has(i)) || (p.d || []).some(d => dset.has(d))
  }
}
function v95Sha256Hex(text){
  const bytes = new TextEncoder().encode(text)
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
  const bitLen = bytes.length * 8
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6)
  const data = new Uint8Array(paddedLen)
  data.set(bytes)
  data[bytes.length] = 0x80
  const view = new DataView(data.buffer)
  view.setUint32(paddedLen - 4, bitLen >>> 0)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000))
  const W = new Uint32Array(64)
  const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0
  for(let off = 0; off < data.length; off += 64){
    for(let i = 0; i < 16; i++){
      W[i] = view.getUint32(off + i * 4)
    }
    for(let i = 16; i < 64; i++){
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3)
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10)
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0
    }
    let a = H[0]
    let b = H[1]
    let c = H[2]
    let d = H[3]
    let e = H[4]
    let f = H[5]
    let g = H[6]
    let h = H[7]
    for(let i = 0; i < 64; i++){
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    H[0] = (H[0] + a) >>> 0
    H[1] = (H[1] + b) >>> 0
    H[2] = (H[2] + c) >>> 0
    H[3] = (H[3] + d) >>> 0
    H[4] = (H[4] + e) >>> 0
    H[5] = (H[5] + f) >>> 0
    H[6] = (H[6] + g) >>> 0
    H[7] = (H[7] + h) >>> 0
  }
  return H.map(x => x.toString(16).padStart(8, '0')).join('')
}
async function v95NamesHash(){
  const names = PIS.map(p => String(p.n || '').replace(/^\(no\s*first\s*name\)\s*/i, '').trim() || 'Name not recorded').join('\n')
  if(window.crypto && crypto.subtle){
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(names))
    return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('')
  }
  return v95Sha256Hex(names)
}
function v95SemanticAllowed(plan){
  if(!plan || !plan.raw || plan.raw.length < 4){
    return false
  }
  const hasName = (plan.concepts || []).some(c => c.kind === 'name')
  // shorthand is fine: the model reads the spelled-out expansion (v95SemanticText), never the abbreviation
  const shortConcept = plan.concepts && plan.concepts.length === 1 && plan.concepts[0].label.length <= 3
  return !hasName && !shortConcept
}
/* What the model embeds: the raw query, or the concept labels when shorthand was expanded.
   A shorthand that names a searched unit is left out: membership already answers it, and thin
   profiles (name + unit only) would otherwise look like the query ("pm&r leg" -> "leg"). */
function v95SemanticText(plan){
  const hasShorthand = (plan.concepts || []).some(c => c.kind === KIND_SH)
  if(!hasShorthand){
    return plan.norm
  }
  const unitNames = new Set((plan.unitIds || []).map(d => fold(cleanUnit(DEPTS[d].n))))
  return plan.concepts.filter(c => !(c.kind === KIND_SH && unitNames.has(fold(c.label)))).map(c => c.label.replace(/"/g, '')).join(' ').trim()
}
/* A profile with no topics, bio, grants and under two papers has a vector that is mostly its unit name: no meaning credit. */
function v95Thin(id){
  const p = PIS[id]
  return !(p.t || []).length && !(p.k || []).length && !facultyDesc(p) && !(p.gn || []).length && (p.p || []).length < 2
}
function v95DecodeBase64(s){
  const bin = atob(String(s || '').trim())
  const out = new Uint8Array(bin.length)
  for(let i = 0; i < bin.length; i++){
    out[i] = bin.charCodeAt(i)
  }
  return out
}
async function v95Vectors(){
  if(V95.vec){
    return V95.vec
  }
  const node = document.getElementById('atlasvec')
  if(!node){
    throw new Error('vectors missing')
  }
  const meta = JSON.parse(node.dataset.meta || '{}')
  if(meta.count !== PIS.length){
    throw new Error('vec count not equal')
  }
  const hash = await v95NamesHash()
  if(hash && meta.namesHash !== hash){
    throw new Error('vec names not equal')
  }
  const bytes = v95DecodeBase64(node.textContent || '')
  if(bytes.length !== meta.count * meta.dims){
    throw new Error('vec length not equal')
  }
  V95.vec = {meta, bytes}
  return V95.vec
}
function v95CloneResults(res){
  const out = Array.from(res || [], r => Object.assign({}, r))
  out._concepts = res._concepts || []
  out._interp = res._interp || []
  out._strong = out.filter(r => r.tier === 'strong')
  out._weak = out.filter(r => r.tier !== 'strong')
  return out
}
function v95Cosine(qvec, vec, id){
  const off = id * vec.meta.dims
  let dot = 0
  for(let j = 0; j < vec.meta.dims; j++){
    dot += qvec[j] * (((vec.bytes[off + j] << 24) >> 24) / vec.meta.scale)
  }
  return dot
}
function v95SemanticFailure(){
  const status = document.getElementById('fSemStatus')
  if(status){
    status.textContent = ''
  }
}
/* refine owns INV-7 and INV-9: semantic reorders within tiers, appends weak related records, and fails visibly. */
const v95Semantic = {
  embedQuery: async text => {
    const mod = await import('./models/lib/transformers.min.js')
    mod.env.allowRemoteModels = false
    mod.env.allowLocalModels = true
    mod.env.localModelPath = './models/'
    if(!V95.pipe){
      V95.pipe = await mod.pipeline('feature-extraction', 'Xenova/bge-small-en-v1.5', {dtype: 'q8'})
    }
    const r = await V95.pipe(text, {pooling: 'cls', normalize: true})
    return Float32Array.from(r.data || r.tolist()[0])
  },
  refine: async (res, plan) => {
    if(!v95SemanticAllowed(plan)){
      return res
    }
    const vec = await v95Vectors()
    const qtext = v95SemanticText(plan)
    if(!qtext){
      return res
    }
    const qvec = await v95Semantic.embedQuery('Represent this sentence for searching relevant passages: ' + qtext)
    if(!qvec || qvec.length !== vec.meta.dims){
      throw new Error('query vec not equal')
    }
    const ordered = [...(res._strong || []), ...(res._weak || [])]
    if(!ordered.length){
      return res
    }
    const keywordIds = new Set(ordered.map(r => r.id))
    const weakByScore = [...(res._weak || [])].sort((a, b) => b.sc - a.sc || PIS[a.id].n.localeCompare(PIS[b.id].n))
    const candidates = [...(res._strong || []), ...weakByScore.slice(0, V95_CONST.SEMANTIC_TOP_K)]
    let minCos = Infinity
    let maxCos = -Infinity
    const scores = new Map()
    for(const r of candidates){
      if(v95Thin(r.id)){
        continue
      }
      const dot = v95Cosine(qvec, vec, r.id)
      scores.set(r.id, dot)
      minCos = Math.min(minCos, dot)
      maxCos = Math.max(maxCos, dot)
    }
    for(let id = 0; id < PIS.length; id++){
      if(keywordIds.has(id) || v95Thin(id)){
        continue
      }
      const dot = v95Cosine(qvec, vec, id)
      if(dot >= V95_CONST.RELATED_COSINE){
        scores.set(id, dot)
        minCos = Math.min(minCos, dot)
        maxCos = Math.max(maxCos, dot)
      }
    }
    const span = Math.max(1e-6, maxCos - minCos)
    const out = v95CloneResults(res)
    const present = new Set(out.map(r => r.id))
    const relatedIds = []
    scores.forEach((dot, id) => {
      if(!present.has(id) && dot >= V95_CONST.RELATED_COSINE){
        relatedIds.push([id, dot])
      }
    })
    relatedIds.sort((a, b) => b[1] - a[1]).slice(0, V95_CONST.RELATED_CAP).forEach(([id]) => {
      out.push({id, sc: 0, rel: 0, bits: 0, tier: 'weak', answered: 0, unit: 0, semanticRelated: true})
      present.add(id)
    })
    out.forEach(r => {
      if(scores.has(r.id)){
        const sem = (scores.get(r.id) - minCos) / span
        r.rel = (1 - V95_CONST.SEMANTIC_ALPHA) * (r.rel || 0) + V95_CONST.SEMANTIC_ALPHA * sem
      }
      r.final = r.rel || 0
      r.sc = rankKey(r.unit || 0, r.answered || 0, r.final)
    })
    out.sort((a, b) => (a.tier === b.tier ? 0 : (a.tier === 'strong' ? -1 : 1)) || b.sc - a.sc || PIS[a.id].n.localeCompare(PIS[b.id].n))
    out._strong = out.filter(r => r.tier === 'strong')
    out._weak = out.filter(r => r.tier !== 'strong')
    return out
  },
  reset: () => {
    V95.vec = null
    V95.pipe = null
    V95.warned = false
  }
}
function v121ShowResults(always){
  const out = document.getElementById('fOut'), m = (typeof MAIN !== 'undefined' && MAIN) || document.querySelector('main');
  if(!out || !m) return;
  const f = document.querySelector('#v-find .finder');
  const stick = f && getComputedStyle(f).position === 'sticky' ? f.getBoundingClientRect().height : 0;
  const mTop = m.getBoundingClientRect().top, oTop = out.getBoundingClientRect().top - mTop;
  const hidden = oTop < stick + 4, far = oTop > m.clientHeight * 0.55;
  if(!always && !hidden && !far) return;
  m.scrollTo({top: Math.max(0, m.scrollTop + oTop - stick - 12), behavior: REDUCE ? 'auto' : 'smooth'});
}
async function v95SemanticRerank(state){
  if(location.protocol === 'file:' || V95.semDead || !v95SemanticAllowed(state.q)){
    return
  }
  const seq = ++V95.seq
  const status = document.getElementById('fSemStatus')
  if(status){
    status.textContent = 'refining by meaning...'
  }
  try{
    const refined = await v95Semantic.refine(state.res, state.q)
    if(seq !== V95.seq || !findState || findState.q !== state.q){
      return
    }
    if(refined && refined !== state.res){
      if(findState.interacted){
        findState.pendingRefined = refined
        renderFind()
      }else{
        state.res = refined
        findState.res = refined
        findState.page = 0
        findState.weakPage = 0
        renderFind()
      }
    }
  }catch(e){
    // v121: the model files are optional; without them keyword and related-term matching stands on its own
    V95.semDead = true
    v95SemanticFailure()
    return
  }
  const done = document.getElementById('fSemStatus')
  if(done && seq === V95.seq && !findState.pendingRefined){
    done.textContent = ''
  }
}
/* ==V95-SEARCH-END== */

/* v103 R9: keep empty-query boot renders off the full V95 search index. */
function v103R9IsEmptyQuery(raw){
  return !fold(raw).trim();
}
function v103R9EmptyPlan(raw){
  return {
    raw: String(raw || ''),
    norm: '',
    concepts: [],
    ignored: [],
    interp: [],
    phrases: [],
    unitIds: []
  };
}
const v103R9BasePlanQuery = planQuery;
planQuery = function(raw){
  if(v103R9IsEmptyQuery(raw)) return v103R9EmptyPlan(raw);
  return v103R9BasePlanQuery(raw);
};
const v103R9BaseParseQuery = parseQuery;
parseQuery = function(raw){
  if(v103R9IsEmptyQuery(raw)) return v103R9EmptyPlan(raw);
  return v103R9BaseParseQuery(raw);
};
const v103R9BaseV95DirQuery = v95DirQuery;
v95DirQuery = function(raw){
  if(v103R9IsEmptyQuery(raw)) return {terms: [], nameWords: [], rows: []};
  return v103R9BaseV95DirQuery(raw);
};


//@endregion j32-L8344
//@region j32-L9015
/* ================= THE INDEX =================
   Built once, on first use, and warmed in an idle moment after boot so the
   first search is not the one that pays for it. Every field a record has is
   read, each with its own weight: what a lab is called and what its unit is
   called matter more per word than the body of a description, and the topic
   vector the source already computed matters most of all. */
/* V95 search logic lives in the marked block above. */

/* ---------- what the reader asked for, resolved ---------- */
function unitFilter(text){ return v95UnitFilter(text); }
function nameFilter(text){
  const parts = String(text||'').toLowerCase().split(/[,\s]+/).filter(x=>x.length>1);
  if(!parts.length) return null;
  return p => parts.some(t=>p._n.split(/[\s.'-]+/).some(w=>w.startsWith(t)));
}

let findState = {ran:false, res:[], page:0, sort:'match', q:null, branches:[]};

//@endregion j32-L9015
//@region j42-L16591
/* S6: typing a person's full name puts that person first. A bio that merely mentions "worked with Dr. X" scored higher
   than X's own record because X has fewer matching bio words. +1e4 beats answered*1e3 for any realistic query length and
   stays under the unit tier (1e5) and the rare-concept boost (1e6), so unit and rare-term queries are unchanged. */
const R35_FULLNAME_BOOST = 1e4;
const r35BaseSearchAll = searchAll;
searchAll = function(plan, allow){
  const out = r35BaseSearchAll(plan, allow);
  const typed = rawTokens(plan && plan.raw || '').filter(w => w.length >= 2 && !STOP.has(w) && !QSTOP.has(w));
  if(typed.length < 2 || typed.length > 4 || !out.length){
    return out;
  }
  let bumped = false;
  out.forEach(r => {
    const nameWords = fold(PIS[r.id].n).split(/[^a-z0-9]+/).filter(Boolean);
    if(typed.every(w => nameWords.includes(w))){
      r.sc += R35_FULLNAME_BOOST;
      bumped = true;
    }
  });
  return bumped ? decorateResults(out, plan) : out;
};

//@endregion j42-L16591
//@region j42-L18465
/* v103 R29: meaning search off unless window.V103_MEANING */
{ const v95On = v95SemanticAllowed; v95SemanticAllowed = function(plan){ return window.V103_MEANING ? v95On(plan) : false; }; }


//@endregion j42-L18465
//@region features-tail

//@endregion features-tail
