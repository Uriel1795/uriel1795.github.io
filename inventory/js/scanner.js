/*
 * scanner.js — live camera barcode scanning.
 *
 * Uses the browser's built-in BarcodeDetector when it exists (Android Chrome,
 * fast) and falls back to the ZXing library everywhere else (iPhone Safari).
 * The camera needs HTTPS (GitHub Pages has it) or http://localhost.
 *
 *   Scanner.start(videoElement, code => { ... })   start camera + detection
 *   Scanner.pause() / Scanner.resume()             stop/start reading, camera stays on
 *   Scanner.stop()                                 turn the camera off
 *   Scanner.decodeImage(file)                      read a code from a photo
 */
const Scanner = (() => {
  const ZX_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
  const NATIVE_FORMATS = ['code_39', 'code_128', 'code_93', 'qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'data_matrix'];
  const READS_NEEDED = 2; // same value twice in a row = no misreads

  let stream = null, track = null, video = null, onCode = null;
  let running = false, timer = 0, busy = false;
  let native = null, zxReader = null, zxLoad = null;
  let last = '', hits = 0;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  function loadZX() {
    if (window.ZXing) return Promise.resolve();
    return zxLoad || (zxLoad = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = ZX_URL; s.onload = res;
      s.onerror = () => { zxLoad = null; rej(new Error('Could not load the scanner library. Check your connection.')); };
      document.head.appendChild(s);
    }));
  }
  function makeZX() {
    if (zxReader) return zxReader;
    const Z = window.ZXing, F = Z.BarcodeFormat;
    const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.CODE_39, F.CODE_128, F.CODE_93, F.QR_CODE, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.DATA_MATRIX]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    zxReader = new Z.MultiFormatReader();
    zxReader.setHints(hints);
    return zxReader;
  }
  async function makeNative() {
    if (!('BarcodeDetector' in window)) return null;
    try {
      const supported = await BarcodeDetector.getSupportedFormats();
      const formats = NATIVE_FORMATS.filter(f => supported.includes(f));
      return formats.length ? new BarcodeDetector({ formats }) : null;
    } catch (e) { return null; }
  }

  // Read one code from whatever is drawn on the canvas.
  async function readCanvas() {
    if (native) {
      try { const r = await native.detect(canvas); if (r && r.length) return r[0].rawValue; } catch (e) { /* fall through */ }
    }
    if (window.ZXing) {
      const Z = window.ZXing;
      try {
        const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
        return makeZX().decodeWithState(bmp).getText();
      } catch (e) { return null; }
      finally { zxReader && zxReader.reset && zxReader.reset(); }
    }
    return null;
  }

  // Grab the middle of the video frame (where the guide box is) and scale it down.
  function grabFrame() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return false;
    const cw = vw * 0.86, ch = vh * 0.6;
    const scale = Math.min(1, 960 / cw);
    canvas.width = Math.round(cw * scale); canvas.height = Math.round(ch * scale);
    ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
    return true;
  }

  async function tick() {
    if (!running) return;
    if (!busy && grabFrame()) {
      busy = true;
      const code = await readCanvas();
      busy = false;
      if (code && running) {
        if (code === last) hits++; else { last = code; hits = 1; }
        if (hits >= READS_NEEDED) { running = false; last = ''; hits = 0; onCode && onCode(code); return; }
      }
    }
    timer = setTimeout(tick, native ? 90 : 140);
  }

  async function start(videoEl, cb) { // cb may be null: camera only, no reading
    if (!window.isSecureContext) throw Object.assign(new Error('The camera only works over https:// (GitHub Pages) or on localhost.'), { name: 'InsecureError' });
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error("This browser can't open the camera."), { name: 'NoCameraError' });
    video = videoEl; onCode = cb;
    if (!stream) {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } },
      });
      track = stream.getVideoTracks()[0];
      try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) { /* not supported */ }
    }
    video.setAttribute('playsinline', ''); video.muted = true;
    video.srcObject = stream;
    await video.play();
    native = native || await makeNative();
    if (!native) await loadZX();
    else loadZX().catch(() => {}); // backup reader for codes the native one misses
    if (cb) resume(); else pause();
  }
  /** The current camera frame at full resolution, as a canvas. */
  function capture() {
    if (!video || !video.videoWidth) return null;
    const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0); return c;
  }
  function setCallback(cb) { onCode = cb; }
  function pause() { running = false; clearTimeout(timer); }
  function resume() { if (!stream) return; last = ''; hits = 0; running = true; clearTimeout(timer); tick(); }
  function stop() {
    pause();
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; track = null;
    if (video) video.srcObject = null;
  }
  function hasTorch() {
    try { return !!(track && track.getCapabilities && track.getCapabilities().torch); } catch (e) { return false; }
  }
  async function setTorch(on) {
    if (!track) return false;
    try { await track.applyConstraints({ advanced: [{ torch: on }] }); return true; } catch (e) { return false; }
  }

  /** Read a code from a photo file (fallback when the live camera isn't available). */
  async function decodeImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      native = native || await makeNative();
      if (!native) await loadZX(); else loadZX().catch(() => {});
      const W = img.naturalWidth, H = img.naturalHeight;
      for (const max of [1600, 1000, 640]) {
        const s = Math.min(1, max / Math.max(W, H));
        canvas.width = Math.round(W * s); canvas.height = Math.round(H * s);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const code = await readCanvas();
        if (code) return code;
      }
      return null;
    } finally { URL.revokeObjectURL(url); }
  }

  return { start, pause, resume, stop, capture, setCallback, hasTorch, setTorch, decodeImage, preload: () => loadZX().catch(() => {}), get active() { return !!stream; } };
})();
