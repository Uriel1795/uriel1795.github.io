/*
 * vision.js — understand a photo of a piece of equipment.
 *
 *   Vision.readPhoto(file, {onStep})  →  { canvas, thumb, barcode, serial, team, embedding }
 *   Vision.classify(embedding, types)  →  [{ typeId, name, score, sim }]  best first
 *   Vision.embed(canvas)               →  Int8 embedding as a base64 string
 *
 * What it uses (all free, all in the browser, nothing is uploaded):
 *   - Barcode: BarcodeDetector (Android) or ZXing (everywhere else).
 *   - Serial number: Tesseract.js text recognition.
 *     The serial is read from the area just under the barcode, several ways, and the
 *     answer most of the readings agree on wins.
 *   - Item type: MobileNet V2 turns the photo into 1280 numbers ("features"). Photos
 *     you teach are stored as features; a new photo is matched to the closest ones (k-nearest neighbours).
 */
const Vision = (() => {
  const TF_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
  const LOCAL_MODEL = 'models/mobilenet/model.json'; // put the model here with tools/get-model.mjs
  const HUB_MODEL = 'https://tfhub.dev/google/tfjs-model/imagenet/mobilenet_v2_100_224/feature_vector/3/default/1';
  const TESS = {
    lib: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
    workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int',
  };
  const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

  const scripts = {};
  function loadScript(src) {
    return scripts[src] || (scripts[src] = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = src; s.onload = res;
      s.onerror = () => { delete scripts[src]; rej(new Error('Could not load ' + src.split('/')[4] + '. Check your connection.')); };
      document.head.appendChild(s);
    }));
  }

  /* ---------- image helpers ---------- */
  async function fileToImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.decoding = 'async';
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("That file isn't a photo the browser can open.")); img.src = url; });
      // Keep a working copy no bigger than 2400px so phones don't run out of memory.
      return toCanvas(img, 2400);
    } finally { URL.revokeObjectURL(url); }
  }
  function toCanvas(src, max) {
    const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
    const s = Math.min(1, max / Math.max(W, H));
    const c = document.createElement('canvas'); c.width = Math.round(W * s); c.height = Math.round(H * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  function thumbOf(canvas, size = 96) {
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const s = Math.min(canvas.width, canvas.height);
    c.getContext('2d').drawImage(canvas, (canvas.width - s) / 2, (canvas.height - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.7);
  }

  /* ---------- barcode with its position ---------- */
  async function findBarcode(canvas) {
    if ('BarcodeDetector' in window) {
      try {
        const bd = new BarcodeDetector();
        const r = await bd.detect(canvas);
        if (r && r.length) {
          const b = r[0].boundingBox;
          return { text: r[0].rawValue, L: b.x, R: b.x + b.width, Y: b.y + b.height / 2, scale: 1 };
        }
      } catch (e) { /* fall back to ZXing */ }
    }
    await Scanner.preload();
    if (!window.ZXing) return null;
    const Z = window.ZXing;
    const hints = new Map(); hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader(); reader.setHints(hints);
    for (const max of [1600, 1000, 640]) {
      const c = toCanvas(canvas, max); const k = canvas.width / c.width;
      try {
        const res = reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c))));
        const p = res.getResultPoints().map(q => [q.getX() * k, q.getY() * k]);
        const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
        return { text: res.getText(), L: Math.min(...xs), R: Math.max(...xs), Y: ys.reduce((a, v) => a + v, 0) / ys.length };
      } catch (e) { /* try a smaller size */ } finally { reader.reset(); }
    }
    return null;
  }

  /* ---------- text recognition ---------- */
  let worker = null, workerP = null;
  async function ocrWorker() {
    if (worker) return worker;
    return workerP || (workerP = (async () => {
      await loadScript(TESS.lib);
      worker = await Tesseract.createWorker('eng', 1, { workerPath: TESS.workerPath, corePath: TESS.corePath, langPath: TESS.langPath, gzip: true });
      return worker;
    })().catch(e => { workerP = null; throw e; }));
  }
  function otsu(ctx, W, H) {
    const d = ctx.getImageData(0, 0, W, H), p = d.data, hist = new Array(256).fill(0);
    for (let i = 0; i < p.length; i += 4) hist[p[i]]++;
    let sum = 0; const tot = W * H; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 128;
    for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = tot - wB; if (!wF) break; sB += t * hist[t]; const v = wB * wF * ((sB / wB) - ((sum - sB) / wF)) ** 2; if (v > best) { best = v; th = t; } }
    for (let i = 0; i < p.length; i += 4) { const v = p[i] > th ? 255 : 0; p[i] = p[i + 1] = p[i + 2] = v; }
    ctx.putImageData(d, 0, 0);
  }
  async function recognize(canvas, psm) {
    const w = await ocrWorker();
    await w.setParameters({ tessedit_char_whitelist: ALNUM, tessedit_pageseg_mode: psm });
    const { data } = await w.recognize(canvas);
    return data.text.replace(/\s+/g, ' ').trim();
  }

  /** Read the serial printed below a barcode. Tested on the VEX V5 controller (reads 22163AG). */
  async function readSerial(canvas, bc) {
    const w = bc.R - bc.L; if (w < 40) return null;
    // Where the serial sits relative to the barcode (measured on V5 controllers).
    const x0 = bc.L - 0.32 * w, y0 = bc.Y + 0.40 * w, cw = 0.95 * w, ch = 0.40 * w;
    const votes = new Map(); let crop = null;
    for (const thresh of [false, true]) for (const hpx of [48, 72]) {
      const s = hpx / (ch * 0.35);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(cw * s)); c.height = Math.max(1, Math.round(ch * s));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#808080'; g.fillRect(0, 0, c.width, c.height);
      g.filter = 'grayscale(1) contrast(1.4)'; g.drawImage(canvas, x0, y0, cw, ch, 0, 0, c.width, c.height); g.filter = 'none';
      if (!crop) crop = c.toDataURL('image/jpeg', 0.8);
      if (thresh) otsu(g, c.width, c.height);
      for (const psm of ['6', '11']) {
        const text = await recognize(c, psm);
        for (const tok of text.split(' ')) {
          if (tok.length < 5 || tok.length > 12 || tok === bc.text.toUpperCase()) continue;
          if ((tok.match(/\d/g) || []).length < 3) continue;
          const pretty = /^\d{4,6}[A-Z]{1,3}$/.test(tok) ? 2 : 1; // looks like a VEX serial
          votes.set(tok, (votes.get(tok) || 0) + pretty);
        }
        // Also catch a VEX-style serial with junk stuck to it (e.g. "22163AGC").
        const m = text.match(/\d{5}[A-Z]{2}/g); if (m) for (const t of m) votes.set(t, (votes.get(t) || 0) + 1);
      }
    }
    let best = null, n = 0; for (const [t, v] of votes) if (v > n) { best = t; n = v; }
    return best ? { text: best, votes: n, crop } : { text: '', votes: 0, crop };
  }

  /** Look for a team sticker like 4610E anywhere in the photo. */
  async function readTeam(canvas, teams) {
    const src = toCanvas(canvas, 1600);
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d'); g.filter = 'grayscale(1) contrast(1.3)'; g.drawImage(src, 0, 0); g.filter = 'none';
    const text = await recognize(c, '11');
    const set = new Set(teams.map(t => t.toUpperCase()));
    for (const tok of text.split(' ')) if (set.has(tok)) return tok;
    return '';
  }

  /* ---------- item type recognition ---------- */
  let model = null, modelP = null, modelSource = '';
  async function loadModel(onStep) {
    if (model) return model;
    return modelP || (modelP = (async () => {
      onStep && onStep('Loading the recognition model (first time only)…');
      await loadScript(TF_URL);
      let m = null;
      try {
        const r = await fetch(LOCAL_MODEL, { method: 'HEAD' });
        if (r.ok) { m = await tf.loadGraphModel(LOCAL_MODEL); modelSource = 'local'; }
      } catch (e) { /* no local copy */ }
      if (!m) { m = await tf.loadGraphModel(HUB_MODEL, { fromTFHub: true }); modelSource = 'tfhub'; }
      tf.tidy(() => { m.predict(tf.zeros([1, 224, 224, 3])); }); // warm up
      model = m; return m;
    })().catch(e => { modelP = null; throw new Error('The recognition model could not load. ' + (e.message || '')); }));
  }
  function encode(vec) { // L2-normalised floats → int8 → base64 (1280 bytes)
    let n = 0; for (const v of vec) n += v * v; n = Math.sqrt(n) || 1;
    const b = new Int8Array(vec.length); let mx = 0;
    for (const v of vec) mx = Math.max(mx, Math.abs(v / n));
    const k = 127 / (mx || 1);
    vec.forEach((v, i) => { b[i] = Math.round((v / n) * k); });
    let s = ''; const u = new Uint8Array(b.buffer); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }
  function decode(str) {
    const s = atob(str); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const b = new Int8Array(u.buffer); const f = new Float32Array(b.length); let n = 0;
    for (let i = 0; i < b.length; i++) { f[i] = b[i]; n += b[i] * b[i]; }
    n = Math.sqrt(n) || 1; for (let i = 0; i < f.length; i++) f[i] /= n;
    return f;
  }
  /** Square centre crop → 224×224 → MobileNet features. */
  async function embed(canvas, onStep) {
    const m = await loadModel(onStep);
    const c = document.createElement('canvas'); c.width = 224; c.height = 224;
    const s = Math.min(canvas.width, canvas.height);
    c.getContext('2d').drawImage(canvas, (canvas.width - s) / 2, (canvas.height - s) / 2, s, s, 0, 0, 224, 224);
    const out = tf.tidy(() => m.predict(tf.browser.fromPixels(c).toFloat().div(255).expandDims(0)));
    const vec = Array.from(await out.data()); out.dispose();
    return encode(vec);
  }
  const cache = new Map();
  const vecOf = e => { let v = cache.get(e); if (!v) { v = decode(e); cache.set(e, v); } return v; };
  /** k-nearest-neighbours vote over every taught photo. types: [{id, name, examples:[{e}]}] */
  function classify(embedding, types, k = 5) {
    const q = vecOf(embedding); const all = [];
    for (const t of types) for (const ex of t.examples || []) {
      const v = vecOf(ex.e); let d = 0; for (let i = 0; i < v.length; i++) d += q[i] * v[i];
      all.push({ id: t.id, sim: d });
    }
    if (!all.length) return [];
    all.sort((a, b) => b.sim - a.sim);
    const top = all.slice(0, Math.min(k, all.length)); const score = new Map(), best = new Map();
    for (const r of top) { score.set(r.id, (score.get(r.id) || 0) + r.sim); best.set(r.id, Math.max(best.get(r.id) || 0, r.sim)); }
    const total = [...score.values()].reduce((a, b) => a + b, 0) || 1;
    return [...score.entries()].map(([id, s]) => ({ typeId: id, name: (types.find(t => t.id === id) || {}).name || '', score: s / total, sim: best.get(id) }))
      .sort((a, b) => b.score - a.score);
  }

  /* ---------- everything for one photo ---------- */
  async function readPhoto(file, { teams = [], wantType = true, wantText = true, onStep, onPart } = {}) {
    const step = t => onStep && onStep(t), part = (k, v) => onPart && onPart(k, v);
    step('Opening photo…');
    const canvas = await fileToImage(file);
    const out = { canvas, thumb: thumbOf(canvas), barcode: null, serial: null, team: '', embedding: '' };
    part('thumb', out.thumb);
    step('Looking for a barcode…');
    out.barcode = await findBarcode(canvas); part('barcode', out.barcode);
    if (wantType) {
      try { out.embedding = await embed(canvas, step); part('embedding', out.embedding); }
      catch (e) { part('typeError', e.message); }
    }
    if (wantText) {
      try {
        step('Reading text on the label…');
        if (out.barcode) { out.serial = await readSerial(canvas, out.barcode); part('serial', out.serial); }
        if (teams.length) { out.team = await readTeam(canvas, teams); part('team', out.team); }
      } catch (e) { part('textError', e.message); }
    }
    step('');
    return out;
  }

  return { readPhoto, classify, embed: (c, s) => embed(c, s), fileToImage, thumbOf, loadModel, get modelSource() { return modelSource; } };
})();
