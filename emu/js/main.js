import { DiscDevice } from './disc-device.js';
import { readDiscInfo } from './disc-info.js';
import { CodeCache } from './code-cache.js';
import { PerformanceReport, describeDevice } from './performance.js';
import { addToZip } from './zip.js';
import { ShaderCache } from './shader-cache.js';
import { MemoryCard } from './memory-card.js';
import { setupKeyboard } from './input.js';
import { Gamepads, padName } from './gamepad.js';
import { setupGamepadDialog } from './gamepad-dialog.js';
import { TouchControls } from './touch.js';
import { Fullscreen, isTouchDevice, keepScreenOn, setupSound } from './mobile.js';
import { VERSION, CORE_VERSION } from './version.js';

const $ = (id) => document.getElementById(id);
const canvas = $('outputCanvas');
const screen = canvas.getContext('bitmaprenderer');
const GB = 1024 ** 3;
const MB = 1024 ** 2;

$('version').textContent = `v${VERSION}`;

let core = null;
let started = false;
let memoryCard = null;
let report = null;

const setStatus = (text, isError = false) => {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
};
const log = (text) => {
  $('log').textContent += `${text}\n`;
  $('log').scrollTop = $('log').scrollHeight;
  if (/^Failed to start/.test(text)) setStatus(text, true);
};

// The browser slows down hidden pages, so freezes around these lines are not the emulator's fault.
document.addEventListener('visibilitychange', () => {
  log(document.hidden ? 'Page went to the background' : 'Page is visible again');
});

const disc = new DiscDevice((message) => setStatus(message, true));

function showDiscStats(s) {
  const lookups = s.hits + s.misses;
  $('sFile').textContent = `${(disc.file.size / GB).toFixed(2)} GB`;
  $('sRead').textContent = `${(s.bytesFromDisk / MB).toFixed(0)} MB`;
  $('sCache').textContent = `${s.cachedChunks} / 64 MB`;
  $('sHits').textContent = lookups ? `${((s.hits / lookups) * 100).toFixed(1)}%` : '–';
  $('sRequests').textContent = s.requests.toLocaleString();
}

// For hosts that can't send the headers that threads need. See sw.js.
async function addHeaders() {
  try {
    const tries = Number(sessionStorage.getItem('addedHeaders')) || 0;
    if (tries >= 3) return false; // don't reload forever
    setStatus(tries ? 'Setting up the player…' : 'Setting up the player for the first time…');
    await navigator.serviceWorker.register(new URL('../sw.js', import.meta.url));
    // It can be there already: reloading with Ctrl+Shift+R skips it, and a normal reload brings it back
    await navigator.serviceWorker.ready;
    sessionStorage.setItem('addedHeaders', tries + 1);
    location.replace(location.href);
    return true;
  } catch {
    return false;
  }
}

async function loadCore() {
  if (!crossOriginIsolated) {
    if (!isSecureContext || location.protocol === 'file:') {
      setStatus('The player needs HTTPS, or to be opened through "node server.js" on this computer.', true);
    } else if (!(await addHeaders())) {
      setStatus("Your browser didn't let the player set itself up. Try Chrome or Edge, outside of a private window.", true);
    }
    return;
  }
  sessionStorage.removeItem('addedHeaders');
  const url = new URL(`../core/Play.js?v=${VERSION}`, import.meta.url).href;
  const { default: Play } = await import(url);
  core = await Play({
    locateFile: (path) => new URL(`../core/${path}?v=${VERSION}`, import.meta.url).href,
    mainScriptUrlOrBlob: url,
    print: log,
    printErr: log,
    // The graphics thread draws off-screen and sends each finished frame here.
    onFramesCaptured: saveCapture,
    onGsFrame: (bitmap) => screen.transferFromImageBitmap(bitmap),
  });
  core.FS.mkdir('/work');
  await new Promise((resolve) => {
    core.onVmReady = resolve;
    core.ccall('initVm', '', [], []);
  });
  if (core.getCoreVersion?.() !== CORE_VERSION) {
    setStatus('Your browser kept an old copy of some files. Press Ctrl+Shift+R to refresh.', true);
    return;
  }
  await setupSaves();
  gamepads.core = core;
  core.setFrameSkip(Number($('frameSkip').value));
  setStatus('Ready. Choose a PS2 disc image you own.');
  $('pick').disabled = false;
}

async function boot(file) {
  if (!core || started) return;
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  if (!['.iso', '.chd', '.cso', '.isz', '.bin', '.elf'].includes(ext)) {
    setStatus(`"${file.name}" isn't a supported file. Use .iso, .chd, .cso, .isz, .bin or .elf.`, true);
    return;
  }

  started = true;
  $('pick').disabled = true;
  $('overlay').hidden = true;
  $('savesLoad').disabled = true; // games don't expect their saves to change while they run
  memoryCard?.start();
  $('reset').hidden = false;
  $('capture').hidden = false;
  $('fps').hidden = false;
  canvas.focus();
  keepScreenOn();
  if (isTouchDevice) fullscreen.enter();
  updateTouch();

  // Translated code and the list of shaders are saved for each game
  const useSavedData = async (game, serial) => {
    setStatus('Starting…');
    const codeCache = new CodeCache(core, game);
    await codeCache.load();
    codeCache.start();
    setStatus('Preparing graphics…');
    const shaderCache = new ShaderCache(core, game, serial);
    await shaderCache.prepare();
    shaderCache.start();
  };

  if (ext === '.elf') {
    // Homebrew programs are small, so these are copied in whole.
    core.FS.writeFile('/work/boot.elf', new Uint8Array(await file.arrayBuffer()));
    $('game').textContent = file.name;
    await useSavedData(`${file.name}:${file.size}`);
    core.bootElf('/work/boot.elf');
  } else {
    disc.open(file);
    $('game').textContent = file.name;
    let game = `${file.name}:${file.size}`;
    let serial;
    if (ext === '.iso') {
      const info = await readDiscInfo(disc);
      serial = info?.serial;
      if (info?.serial) game = `${info.serial}:${file.size}`;
      if (info?.serial) $('game').textContent = `${file.name} (${info.serial})`;
      if (!info?.isPs2) log('Warning: no PS2 boot entry found on this disc.');
    }
    await useSavedData(game, serial);
    disc.connect(core);
    core.bootDiscImage(`disc${ext}`);
  }
  setStatus(isTouchDevice ? 'Running. Tap Fullscreen to play.' : 'Running. Click the screen to give it keyboard focus.');

  core.clearStats();
  core.fetchGsBusyTime();
  let last = performance.now();
  // Running totals, see getStatTime() in the core
  const readTimes = () => [0, 1, 2, 3].map((i) => core.getStatTime(i));
  let lastTimes = readTimes();
  report = new PerformanceReport(core, log);
  setInterval(() => {
    const now = performance.now();
    const elapsed = now - last;
    last = now;
    const fps = ((core.getFrames() * 1000) / elapsed).toFixed(0);
    core.clearStats();
    $('sFps').textContent = fps;
    const percent = (ms) => `${Math.min(Math.max((ms / elapsed) * 100, 0), 100).toFixed(0)}%`;
    const times = readTimes();
    const [idle, graphics, discWait, compile] = times.map((t, i) => t - lastTimes[i]);
    lastTimes = times;
    const processor = percent(elapsed - idle - graphics - discWait);
    const gpu = percent(core.fetchGsBusyTime());
    $('sProcessor').textContent = processor;
    report.addSecond(Number(fps), parseInt(processor, 10), parseInt(gpu, 10));
    $('sGraphics').textContent = gpu;
    // Also over the game, so that it's visible in fullscreen and in recordings
    let details = `PS2 CPU ${processor} · graphics ${gpu}`;
    const skipped = core.fetchSkippedRatio();
    $('sSkipped').textContent = `${(skipped * 100).toFixed(0)}%`;
    if (skipped > 0) details += ` · skipping ${(skipped * 100).toFixed(0)}%`;
    if (compile > elapsed * 0.05) details += ` · translating ${percent(compile)}`;
    if (discWait > elapsed * 0.05) details += ` · disc ${percent(discWait)}`;
    $('fps').innerHTML = `${fps} FPS<small>${details}</small>`;
    $('sCompile').textContent = percent(compile);
    $('sDisc').textContent = percent(discWait);
    $('sBlocks').textContent = core.getCompileCount().toLocaleString();
    $('sSaved').textContent = core.getSavedFunctionCount().toLocaleString();
    if (disc.stats) showDiscStats(disc.stats);
  }, 1000);
}

// Saves the graphics commands of a few frames, to replay when tracking down a visual bug.
function saveCapture(bytes) {
  const link = document.createElement('a');
  // With everything else that's needed to find out why it's slow
  const text = [`PS2 Web Player ${VERSION}`, describeDevice(), report?.describe() ?? '', '', $('log').textContent].join('\n');
  let file = new Blob([bytes]);
  try {
    file = addToZip(bytes, { name: 'performance.txt', data: new TextEncoder().encode(text), time: Date.now() });
  } catch (err) {
    console.warn(err);
  }
  link.href = URL.createObjectURL(file);
  link.download = 'ps2-frame-capture.zip';
  link.click();
  URL.revokeObjectURL(link.href);
  $('capture').disabled = false;
  setStatus('Frame captured: ps2-frame-capture.zip is in your Downloads folder.');
}

const tryBoot = (file) => boot(file).catch((err) => setStatus(err.message, true));

$('pick').onclick = () => $('file').click();
$('file').onchange = (e) => e.target.files[0] && tryBoot(e.target.files[0]);
$('reset').onclick = async () => {
  await memoryCard?.flush();
  location.reload();
};
$('fullscreen').onclick = () => {
  fullscreen.enter();
  canvas.focus();
};
$('exitFullscreen').onclick = () => fullscreen.exit();
function capture() {
  if (!started || $('capture').disabled) return;
  $('capture').disabled = true;
  setStatus('Capturing…');
  core.captureFrames();
  canvas.focus();
}
$('capture').onclick = capture;
canvas.addEventListener('keydown', (e) => {
  if (e.isTrusted && e.code === 'KeyC' && !e.repeat) capture();
});
canvas.onclick = () => canvas.focus();

addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) tryBoot(e.dataTransfer.files[0]);
});

async function setupSaves() {
  const card = new MemoryCard(core, (err) => {
    showSaves();
    showBadge(err ? "Couldn't keep this save" : 'Saved', !!err);
    if (err) setStatus("Your browser didn't let the player keep your save. Use Download saves before you close the page.", true);
  });
  try {
    await card.load();
  } catch (err) {
    log(`Saves are not available: ${err?.message}`);
    $('savesNone').textContent = "This browser doesn't let the player keep saves, so they're lost when you close the page. Private windows do this.";
    return;
  }
  memoryCard = card;
  $('savesLoad').disabled = false;
  showSaves();
}

function showSaves() {
  const saves = memoryCard.list();
  $('savesNone').hidden = saves.length > 0;
  $('savesDownload').disabled = !saves.length;
  $('saves').replaceChildren(...saves.map(({ title, size, time }) => {
    const item = document.createElement('li');
    const details = document.createElement('small');
    const date = new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    details.textContent = `${time ? `${date} · ` : ''}${Math.ceil(size / 1024)} KB`;
    item.append(title, details);
    return item;
  }));
}

let badgeTimer;
function showBadge(text, isError) {
  $('savedBadge').textContent = text;
  $('savedBadge').className = isError ? 'show error' : 'show';
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => { $('savedBadge').className = ''; }, isError ? 8000 : 2500);
}

$('savesDownload').onclick = async () => {
  const day = new Date().toLocaleDateString('sv'); // 2026-12-30
  const file = new File([memoryCard.export()], `ps2-saves-${day}.zip`, { type: 'application/zip' });
  if (isTouchDevice && navigator.canShare?.({ files: [file] })) {
    // Phones offer to put it in Files, or to send it to another device
    await navigator.share({ files: [file] }).catch((err) => {
      if (err.name !== 'AbortError') setStatus(`Couldn't share your saves: ${err.message}`, true);
    });
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};
function askToReplace(saves) {
  const dialog = $('replaceDialog');
  $('replaceList').replaceChildren(...saves.map((save) => {
    const item = document.createElement('li');
    item.textContent = save.title;
    return item;
  }));
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'replace'), { once: true });
  });
}
$('savesLoad').onclick = () => $('savesFile').click();
$('savesFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || started || $('replaceDialog').open) return;
  try {
    const count = await memoryCard.import(file, askToReplace);
    if (count) setStatus(`Loaded ${count} ${count === 1 ? 'save' : 'saves'}. Choose a disc image to play.`);
  } catch (err) {
    setStatus(err.message, true);
  }
  showSaves();
};

// Browsers can refuse storage, the setting then lasts until the page is closed.
try {
  const saved = localStorage.getItem('frameSkip');
  if (['0', '1', '2'].includes(saved)) $('frameSkip').value = saved;
} catch {}
$('frameSkip').onchange = () => {
  core?.setFrameSkip(Number($('frameSkip').value));
  try { localStorage.setItem('frameSkip', $('frameSkip').value); } catch {}
  if (started) canvas.focus();
};

setupKeyboard(canvas);
const gamepads = new Gamepads(() => {
  const names = [0, 1].map((player) => gamepads.getPad(player))
    .map((pad, player) => pad && `Player ${player + 1}: ${padName(pad)}`).filter(Boolean);
  $('gamepad').textContent = names.join(' · ') || 'No controller. Press a button on it to connect.';
  gamepadDialog.refresh();
  updateTouch();
});
gamepads.touch = new TouchControls($('touch'));

function updateTouch() {
  const mode = $('touchMode').value;
  const wanted = mode === 'on' || (mode === 'auto' && isTouchDevice && !gamepads.getPad(0));
  gamepads.touch.show(wanted && started && fullscreen.active);
  // Nothing reads the on-screen controller once it's hidden, so don't leave anything held down
  if (!gamepads.touch.active) gamepads.release();
}
// Fullscreen the wrapper, not the canvas, so that everything over the game stays visible
const fullscreen = new Fullscreen(canvas.parentElement, updateTouch);
try {
  const saved = localStorage.getItem('touchMode');
  if (['auto', 'on', 'off'].includes(saved)) $('touchMode').value = saved;
} catch {}
$('touchMode').onchange = () => {
  try { localStorage.setItem('touchMode', $('touchMode').value); } catch {}
  updateTouch();
};
if (isTouchDevice) {
  $('savesFile').removeAttribute('accept');
  $('file').removeAttribute('accept'); // phones gray out files with extensions they don't know
  $('dropHint').hidden = true;
  $('homeHint').hidden = !fullscreen.needsHomeScreen;
}
setupSound();

const gamepadDialog = setupGamepadDialog(gamepads, () => canvas.focus());
$('controller').onclick = () => gamepadDialog.open();

loadCore().catch((err) => setStatus(`Couldn't load the PS2 core: ${err.message}`, true));
