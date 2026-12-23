#!/usr/bin/env node
// Zero-dependency build: joins the regions listed in build.manifest.json, in order, into dist/Emory_Lab_Atlas.html.
//   node build.mjs                 build
//   node build.mjs --check FILE    build, then require the output to be byte-identical to FILE
// Region markers (stripped here):  CSS /*@region N*/ … /*@endregion N*/   JS //@region N … //@endregion N
//                                  HTML <!--@region N--> … <!--@endregion N-->
// A file under src/data/ is inserted whole. Every region in every module must be listed exactly once.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, 'dist', 'Emory_Lab_Atlas.html');
const manifest = JSON.parse(readFileSync(join(ROOT, 'build.manifest.json'), 'utf8'));

const MARK = {
  '.css':  [n => `/*@region ${n}*/\n`, n => `\n/*@endregion ${n}*/\n`, /\/\*@region (\S+)\*\/\n/g],
  '.js':   [n => `//@region ${n}\n`, n => `\n//@endregion ${n}\n`, /\/\/@region (\S+)\n/g],
  '.html': [n => `<!--@region ${n}-->\n`, n => `\n<!--@endregion ${n}-->\n`, /<!--@region (\S+)-->\n/g],
};
const cache = new Map();
function regionsOf(file) {
  if (cache.has(file)) return cache.get(file);
  const src = readFileSync(join(ROOT, file), 'utf8');
  const m = MARK[extname(file)];
  if (!m) throw new Error(`no region syntax for ${file}`);
  const regions = new Map();
  let at = 0;
  while (at < src.length) {
    m[2].lastIndex = at;
    const open = m[2].exec(src);
    const gap = src.slice(at, open ? open.index : src.length);
    if (gap.trim()) throw new Error(`${file}: text outside any region near offset ${at}: ${JSON.stringify(gap.slice(0, 80))}`);
    if (!open) break;
    const name = open[1], start = open.index + open[0].length, endTag = m[1](name);
    const end = src.indexOf(endTag, start);
    if (end < 0) throw new Error(`${file}: region ${name} is not closed (expected ${JSON.stringify(endTag)})`);
    if (regions.has(name)) throw new Error(`${file}: region ${name} appears twice`);
    regions.set(name, src.slice(start, end));
    at = end + endTag.length;
  }
  const entry = { regions, used: new Set() };
  cache.set(file, entry);
  return entry;
}

const parts = [];
for (const e of manifest.entries) {
  if ('text' in e) { parts.push(e.text); continue; }
  if (!('region' in e)) { parts.push(readFileSync(join(ROOT, e.file), 'utf8')); continue; }
  const f = regionsOf(e.file);
  if (!f.regions.has(e.region)) throw new Error(`${e.file}: region ${e.region} is listed in the manifest but missing`);
  if (f.used.has(e.region)) throw new Error(`${e.file}: region ${e.region} is listed twice`);
  f.used.add(e.region);
  parts.push(f.regions.get(e.region));
}
for (const [file, f] of cache) for (const name of f.regions.keys())
  if (!f.used.has(name)) throw new Error(`${file}: region ${name} is not in build.manifest.json`);

const html = parts.join('');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
const sha = createHash('sha256').update(html).digest('hex');
console.log(`built ${OUT} (${(Buffer.byteLength(html) / 1e6).toFixed(2)} MB, sha256 ${sha.slice(0, 16)}…)`);

const i = process.argv.indexOf('--check');
if (i > 0) {
  const ref = readFileSync(process.argv[i + 1]);
  const refSha = createHash('sha256').update(ref).digest('hex');
  if (refSha !== sha) {
    const a = Buffer.from(html), n = Math.min(a.length, ref.length);
    let k = 0; while (k < n && a[k] === ref[k]) k++;
    console.error(`MISMATCH with ${process.argv[i + 1]} at byte ${k}: built ${JSON.stringify(a.slice(k, k + 60).toString())} vs ${JSON.stringify(ref.slice(k, k + 60).toString())}`);
    process.exit(1);
  }
  console.log(`identical to ${process.argv[i + 1]}`);
}
