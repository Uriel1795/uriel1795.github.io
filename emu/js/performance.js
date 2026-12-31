// Finds where the PS2 processor's time goes, for the core log and for frame captures.
// The core only keeps track of what it's doing right now, this looks at it many times per second.
const SAMPLE_INTERVAL = 7; // milliseconds, not a divider of a frame so that every part of it is seen
const REPORT_INTERVAL = 20; // seconds
const FULL_SPEED = 57; // nothing to report when the game runs at least this fast

// Same order as WEB_ACTIVITY in the core
const NAMES = ['other', 'waiting', 'translating', 'EE', 'VU0', 'VU1', 'GIF', 'DMA', 'IOP', 'sound', '3D data'];
// Same order as WEB_COUNT in the core
const COUNTS = ['VIF1 transfers', 'KB', 'VU1 programs', 'VU1 uploads', 'GIF transfers', 'SPR transfers', 'VIF1 reads'];
const WITH_ADDRESS = { 3: 'EE', 5: 'VU1', 8: 'IOP' };

export class PerformanceReport {
  constructor(core, log) {
    this.core = core;
    this.log = log;
    this.latest = '';
    this.clear();
    setInterval(() => document.hidden || this.sample(), SAMPLE_INTERVAL);
  }

  clear() {
    this.seconds = 0;
    this.frames = 0;
    this.processor = 0;
    this.graphics = 0;
    this.samples = 0;
    this.activities = new Array(NAMES.length).fill(0);
    this.addresses = new Map();
    this.counts = this.getCounts();
  }

  getCounts() {
    return this.core.getCounts().split(',').map(Number);
  }

  sample() {
    const value = this.core.getActivity();
    const activity = value % 16;
    this.samples++;
    this.activities[activity]++;
    if (!WITH_ADDRESS[activity]) return;
    this.addresses.set(value, (this.addresses.get(value) ?? 0) + 1);
  }

  // Called every second
  addSecond(fps, processor, graphics) {
    if (document.hidden) return this.clear();
    this.seconds++;
    this.frames += fps;
    this.processor += processor;
    this.graphics += graphics;
    if (this.seconds < REPORT_INTERVAL) return;
    this.latest = this.describe();
    if (this.frames / this.seconds < FULL_SPEED) this.log(this.latest);
    this.clear();
  }

  describe() {
    if (!this.seconds || !this.samples) return this.latest;
    const average = (total) => (total / this.seconds).toFixed(0);
    const percent = (count) => `${((count * 100) / this.samples).toFixed(0)}%`;
    const parts = this.activities
      .map((count, i) => ({ name: NAMES[i], count }))
      .filter(({ count }) => count * 100 >= this.samples)
      .sort((a, b) => b.count - a.count)
      .map(({ name, count }) => `${name} ${percent(count)}`);
    const busiest = [...this.addresses].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([value, count], i) => {
      const name = WITH_ADDRESS[value % 16];
      const address = Math.floor(value / 16);
      // A game that waits for something shows up as a few instructions that take a lot of time
      const code = name === 'EE' && i < 3 ? ` [${this.core.getInstructions(address, 8)}]` : '';
      return `${name} ${address.toString(16).padStart(8, '0')} ${percent(count)}${code}`;
    });
    // For each frame, what the 3D part of the PS2 has to do
    const frames = Math.max(this.frames, 1);
    const counts = this.getCounts().map((count, i) => {
      const amount = ((count - this.counts[i]) >>> 0) / (COUNTS[i] === 'KB' ? 64 : 1) / frames;
      return `${COUNTS[i]} ${amount.toFixed(amount < 10 ? 1 : 0)}`;
    });
    return `Performance: ${average(this.frames)} FPS, PS2 CPU ${average(this.processor)}%, graphics ${average(this.graphics)}%`
      + ` | ${parts.join(', ')} | per frame: ${counts.join(', ')} | busiest: ${busiest.join(', ')}`;
  }
}

// What the page runs on
export function describeDevice() {
  let gpu = 'unknown';
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* only for information */ }
  return [
    `Browser: ${navigator.userAgent}`,
    `Graphics: ${gpu}`,
    `Processor cores: ${navigator.hardwareConcurrency}, memory: ${navigator.deviceMemory ?? 'unknown'} GB`,
  ].join('\n');
}
