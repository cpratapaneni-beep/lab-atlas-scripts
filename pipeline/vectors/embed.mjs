#!/usr/bin/env node
// Offline embedder for the atlas meaning-search vectors. Reads a JSON array of strings, writes one int8 vector
// (dims bytes, value = round(x * scale), clamped) per string, in order, to a binary file.
//   node pipeline/vectors/embed.mjs IN.json OUT.bin [--cache DIR] [--batch N]
// Model: Xenova/bge-small-en-v1.5, dtype q8, CLS pooling, L2-normalized: the same call the page makes for a query
// (src/core/features.js v95Semantic.embedQuery), minus the query instruction prefix (documents take none).
import { pipeline, env } from '@huggingface/transformers';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const [IN, OUT] = process.argv.slice(2);
const SCALE = 127, BATCH = Number(arg('--batch', 1));
env.cacheDir = arg('--cache', new URL('../.cache/hf', import.meta.url).pathname);
mkdirSync(env.cacheDir, { recursive: true });
const texts = JSON.parse(readFileSync(IN, 'utf8'));
const pipe = await pipeline('feature-extraction', 'Xenova/bge-small-en-v1.5', { dtype: 'q8' });
let out = null, dims = 0;
const t0 = Date.now();
for (let i = 0; i < texts.length; i += BATCH) {
  const chunk = texts.slice(i, i + BATCH);
  const r = await pipe(chunk.length === 1 ? chunk[0] : chunk, { pooling: 'cls', normalize: true });
  dims = r.dims[r.dims.length - 1];
  if (!out) out = new Int8Array(texts.length * dims);
  for (let k = 0; k < chunk.length; k++)
    for (let j = 0; j < dims; j++)
      out[(i + k) * dims + j] = Math.max(-127, Math.min(127, Math.round(r.data[k * dims + j] * SCALE)));
  if ((i / BATCH) % 200 === 0) process.stderr.write(`  embedded ${Math.min(i + BATCH, texts.length)}/${texts.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
}
writeFileSync(OUT, Buffer.from(out ? out.buffer : new ArrayBuffer(0)));
process.stderr.write(`  done: ${texts.length} vectors x ${dims} dims in ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
