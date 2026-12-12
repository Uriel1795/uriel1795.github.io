// Downloads the MobileNet V2 image model into models/mobilenet/ so the site
// doesn't depend on TensorFlow Hub at runtime. Run once from the inventory folder:
//
//   node tools/get-model.mjs
//
// Then commit the models/ folder (about 9 MB). Needs Node 18 or newer.
import { mkdir, writeFile } from 'node:fs/promises';

const HUB = 'https://tfhub.dev/google/tfjs-model/imagenet/mobilenet_v2_100_224/feature_vector/3/default/1';
const OUT = new URL('../models/mobilenet/', import.meta.url);

async function get(name) {
  const url = `${HUB}/${name}?tfjs-format=file`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

await mkdir(OUT, { recursive: true });
const modelJson = await get('model.json');
await writeFile(new URL('model.json', OUT), modelJson);
const manifest = JSON.parse(modelJson.toString()).weightsManifest;
const files = manifest.flatMap(g => g.paths);
let total = modelJson.length;
for (const f of files) {
  process.stdout.write(`Downloading ${f}… `);
  const buf = await get(f);
  await writeFile(new URL(f, OUT), buf);
  total += buf.length;
  console.log(`${(buf.length / 1e6).toFixed(1)} MB`);
}
console.log(`Done: ${files.length + 1} files, ${(total / 1e6).toFixed(1)} MB in models/mobilenet/`);
