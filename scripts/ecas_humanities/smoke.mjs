// node smoke.mjs FILE.html [shots dir]: humanities checks on a built page
import { createRequire } from 'module'; import { pathToFileURL } from 'url'; import path from 'path';
let chromium; try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { ({ chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs')); }
const [file, shots] = process.argv.slice(2), b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [], ext = [], out = {}, bad = []; const ok = (n, v) => { if (!v) bad.push(n); };
p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); p.on('request', r => /^(file|data|blob):/.test(r.url()) || ext.push(r.url()));
await p.goto(pathToFileURL(path.resolve(file)).href); await p.waitForTimeout(1500);
const go = async v => { await p.evaluate(v => openAtlas(v, null), v); await p.waitForTimeout(900); await p.evaluate(() => { const d = document.querySelector('#discOk'); if (d && d.offsetParent) d.click(); }); await p.waitForTimeout(400); };
const shot = n => shots && p.screenshot({ path: `${shots}/hum_${n}.png` });
Object.assign(out, await p.evaluate(() => ({ people: PIS.length, depts: DEPTS.length, hum: LABN[6], insts: INSTS.length, vec: JSON.parse(document.getElementById('atlasvec').dataset.meta || '{}').count })));
ok('people', out.people === 7899); ok('depts', out.depts === 138); ok('hum', out.hum === 552); ok('vectors', out.vec === out.people);
await go('directory');
out.deptPeople = await p.evaluate(() => { const r = {}; for (const n of ['English', 'History', 'Philosophy', 'Religion', 'Music']) { const i = DEPTS.findIndex(d => d.n === n); openDirectory({ dept: i }); r[n] = [DEPTS[i].c, +document.querySelector('#dResultCount').textContent.match(/[\d,]+/)[0]]; } return r; });
ok('dept filter counts', Object.values(out.deptPeople).every(([a, c]) => a === c && a > 0)); await p.waitForTimeout(500); await shot('directory');
out.picker = await p.evaluate(() => { document.querySelector('#dUnit').click(); const q = document.querySelector('#dUnitQ'); q.value = 'german'; q.dispatchEvent(new Event('input', { bubbles: true })); return document.querySelector('#dUnitList').innerText.trim().slice(0, 60); }); ok('picker', /German Studies/.test(out.picker));
await go('find'); out.find = {};
for (const q of ['medieval history', 'African American literature', 'film theory', 'Sanskrit', 'creative writing poetry', 'DNA repair in cancer']) out.find[q] = await p.evaluate(async q => { document.querySelector('#fTopics').value = q; runFind(); await new Promise(r => setTimeout(r, 400)); const R = findState.res.slice(0, 5).map(x => PIS[x.id]); return [document.querySelector('#fOut .res-head .eyebrow')?.textContent, R.filter(x => x.l === 6).length, R.map(x => x.n).join(', ')]; }, q);
for (const [q, v] of Object.entries(out.find)) ok('find ' + q, q.startsWith('DNA') ? /^112 strong/.test(v[0]) && v[1] === 0 : v[1] >= 3);
await p.evaluate(() => { document.querySelector('#fTopics').value = 'African American literature'; runFind(); }); await p.waitForTimeout(700); await shot('find');
const id = await p.evaluate(() => PIS.find(x => x.n === 'Ruby Lal').id); await p.evaluate(i => openProfile(i), id); await p.waitForTimeout(800); await shot('profile');
out.card = await p.evaluate(() => document.querySelector('#sheet .wdcard').innerText.replace(/\s+/g, ' ')); ok('card', /Humanities/.test(out.card) && !/bench score|confidence/.test(out.card));
await p.evaluate(() => closeSheet()); await go('graph'); out.graph = await p.evaluate(i => { focusPI(i, 2); return nodes.length; }, id); await p.waitForTimeout(2500); await shot('graph'); ok('graph', out.graph > 10);
out.map = await p.evaluate(() => { buildMap([5]); return nodes.length; }); ok('map', out.map === await p.evaluate(() => DEPTS.filter(d => d.i === 5 && d.c >= 8).length));   // the map hides departments under 8 people
 await p.waitForTimeout(2000); await shot('map');
await go('atlas'); await p.evaluate(() => { document.querySelector('.unit[data-i="5"] .unit-row').click(); document.querySelector('.unit[data-i="5"]').scrollIntoView(); }); await p.waitForTimeout(900); await shot('atlas');
out.ecas = await p.evaluate(() => document.querySelector('.unit[data-i="5"] .unit-row').innerText.replace(/\s+/g, ' ')); ok('ecas humanities', /humanities 4\d\d/.test(out.ecas) && /Arts and Sciences/.test(out.ecas));
out.overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok('overflow', out.overflow === 0); ok('errors', !errs.length); ok('external', !ext.length);
console.log(JSON.stringify(out, null, 1)); console.log(bad.length ? 'FAILED: ' + bad.join(', ') : 'PASS', errs.slice(0, 4), ext.slice(0, 3)); await b.close(); process.exit(bad.length ? 1 : 0);
