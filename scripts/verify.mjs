#!/usr/bin/env node
/* Checks a built atlas page end to end. Usage: node scripts/verify.mjs [dist/Emory_Lab_Atlas.html]
   Needs Playwright (npm i -D playwright && npx playwright install chromium). Exit code 0 = every check passed.
   Lanes run in parallel: desktop light, desktop dark, phone, reduced motion. Expected counts are read from the page's own
   data where possible; the search baseline below is the one figure to update when the data or ranking changes on purpose. */
import { createRequire } from 'module'; import { pathToFileURL } from 'url'; import path from 'path'; import fs from 'fs';
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch { try { ({ chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs')); } catch { console.error('Playwright is not installed. See the note at the top of this file.'); process.exit(2); } }
const file = path.resolve(process.argv[2] || 'dist/Emory_Lab_Atlas.html');
if (!fs.existsSync(file)) { console.error('No such file: ' + file + '\nBuild it first: node build.mjs'); process.exit(2); }
const SEARCH = { q: 'DNA repair in cancer', strong: 112, top: ['David Yu', 'Baek Kim'] };
const LANES = [['desktop light', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }], ['desktop dark', { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }],
  ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' }], ['reduced motion', { viewport: { width: 1024, height: 800 }, reducedMotion: 'reduce' }]];
const b = await chromium.launch(); let failed = 0;

async function lane([name, opts]) {
  const out = [], ok = (what, pass, info = '') => out.push([!!pass, what, info]);
  const c = await b.newContext(opts), p = await c.newPage(), errs = [], ext = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160))); p.on('console', m => m.type() === 'error' && errs.push(m.text().slice(0, 160)));
  p.on('request', r => /^(file|data|blob):/.test(r.url()) || ext.push(r.url().slice(0, 100)));
  const wait = ms => p.waitForTimeout(ms), flow = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.goto(pathToFileURL(file).href); await wait(1500);
  ok('landing fits the screen', await flow() <= 0);
  const wide = [];
  for (const v of ['atlas', 'find', 'directory', 'graph', 'mentors', 'notes']) {
    await p.evaluate(v => openAtlas(v, null), v); await wait(700);
    await p.evaluate(() => { const d = document.querySelector('#discOk'); if (d && d.offsetParent) d.click(); }); await wait(200);
    if (await flow() > 0) wide.push(v);
    if (!await p.evaluate(v => document.querySelector('#v-' + v).offsetHeight > 200, v)) wide.push(v + ' is empty');
  }
  ok('every view opens and fits', !wide.length, wide.join(', '));
  const d = await p.evaluate(() => { let nih = 0, vec = 0; try { vec = JSON.parse(document.getElementById('atlasvec').dataset.meta).count; } catch (e) {}
    PIS.forEach(q => { const g = atlasFeatures.grantsSummary(q.id); if ((q.a || 0) !== g.active || (q.m || 0) !== g.activeAmount) nih++; });
    return { n: PIS.length, vec, nih, badDept: PIS.filter(q => (q.d || []).some(i => !DEPTS[i])).length, noName: PIS.filter(q => !q.n).length, meta: document.querySelector('meta[name=description]').content }; });
  ok('a search vector for every person', d.vec === d.n, `${d.vec} of ${d.n}`); ok('NIH figures agree with the award rows', d.nih === 0, d.nih + ' differ');
  ok('names and departments present', !d.badDept && !d.noName); ok('page description states the right count', d.meta.includes(d.n.toLocaleString('en-US')));
  const f = await p.evaluate(async q => { openAtlas('find', null); document.querySelector('#fTopics').value = q; runFind(); await new Promise(r => setTimeout(r, 500));
    return { head: document.querySelector('#fOut .res-head .eyebrow')?.textContent || '', top: findState.res.slice(0, 5).map(x => PIS[x.id].n) }; }, SEARCH.q);
  ok(`"${SEARCH.q}" results`, f.head.startsWith(SEARCH.strong + ' strong') && SEARCH.top.every(n => f.top.includes(n)), f.head + ' | ' + f.top.join(', '));
  const h = await p.evaluate(async () => { const t = {}; for (const [q, d] of [['history', 'History'], ['theology', 'Theology'], ['economics', 'Economics'], ['political science', 'Political Science'], ['African American literature', '']]) { document.querySelector('#fTopics').value = q; runFind(); await new Promise(r => setTimeout(r, 300));
      t[q] = findState.res.slice(0, 5).filter(x => (d ? 1 : PIS[x.id].l === 6) && (!d || PIS[x.id].d.some(i => DEPTS[i].n === d))).length; } document.querySelector('#fTopics').value = 'DNA repair in cancer'; runFind(); return t; });
  ok('humanities and social science searches find their faculty', Object.values(h).every(n => n >= 4), JSON.stringify(h));
  const dir = await p.evaluate(() => { const i = DEPTS.findIndex(x => x.n === 'English'); openDirectory({ dept: i }); return [DEPTS[i].c, +(document.querySelector('#dResultCount').textContent.match(/[\d,]+/) || ['0'])[0].replace(',', '')]; });
  ok('department filter count', dir[0] === dir[1] && dir[0] > 0, dir.join(' vs '));
  await p.evaluate(() => openProfile(findState.res[1].id)); await wait(700);
  const inside = []; for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); inside.push(await p.evaluate(() => document.querySelector('#sheet').contains(document.activeElement))); }
  ok('focus stays inside an open profile', inside.every(Boolean)); await p.keyboard.press('Escape'); await wait(500);
  ok('Escape closes the profile', await p.evaluate(() => !document.querySelector('#sheet').classList.contains('on')));
  ok('graph centers on a person', await p.evaluate(() => { go('graph'); focusPI(findState.res[1].id, 2); return nodes.length > 10 && nodes.length <= 87; }));
  ok('My experience stays removed', await p.evaluate(() => !document.querySelector('#v-experience, [data-v="experience"]')));
  if (opts.reducedMotion) ok('nothing animates', await p.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).length === 0));
  ok('no page errors', !errs.length, errs.slice(0, 3).join(' | ')); ok('no outside requests', !ext.length, ext.slice(0, 3).join(' | '));
  await c.close();
  return `\n${name}\n` + out.map(([pass, w, i]) => { if (!pass) failed++; return `  ${pass ? 'ok  ' : 'FAIL'} ${w}${i && !pass ? ': ' + i : ''}`; }).join('\n');
}
for (let i = 0; i < LANES.length; i += 2) for (const t of await Promise.allSettled(LANES.slice(i, i + 2).map(lane))) { if (t.status === 'rejected') { failed++; console.log('\nFAIL lane crashed: ' + String(t.reason).slice(0, 300)); } else console.log(t.value); }
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed'); await b.close(); process.exit(failed ? 1 : 0);
