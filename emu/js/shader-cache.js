// Remembers which shaders each game uses and creates them before it starts. Creating them
// when an effect shows up for the first time makes the game freeze for a moment.
import { CORE_VERSION } from './version.js';
import { KNOWN_SHADERS } from './known-shaders.js';

const PREFIX = 'shaders:';
const MAX_COUNT = 1000;
const MAX_WAIT = 60000;

export class ShaderCache {
  constructor(core, game, serial) {
    this.core = core;
    this.key = `${PREFIX}${CORE_VERSION}:${game}`;
    this.shaders = new Set(KNOWN_SHADERS[serial] ?? []);
  }

  // Never prevents the game from starting
  async prepare() {
    try {
      for (const key of Object.keys(localStorage)) {
        // Numbers can have another meaning in another version of the core
        if (key.startsWith(PREFIX) && !key.startsWith(`${PREFIX}${CORE_VERSION}:`)) localStorage.removeItem(key);
      }
      const saved = JSON.parse(localStorage.getItem(this.key) ?? '[]');
      for (const shader of saved) if (Number.isSafeInteger(shader) && shader >= 0) this.shaders.add(shader);
    } catch (err) {
      console.warn('Saved shaders are not available:', err);
    }
    if (!this.shaders.size) return;
    this.core.prepareShaders([...this.shaders].slice(0, MAX_COUNT));
    const start = performance.now();
    while (this.core.isPreparingShaders() && performance.now() - start < MAX_WAIT) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }

  start() {
    setInterval(() => this.save(), 5000);
    addEventListener('pagehide', () => this.save());
  }

  save() {
    const added = this.core.takeNewShaders();
    if (!added.length || this.shaders.size > MAX_COUNT) return;
    for (const shader of added) this.shaders.add(shader);
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.shaders]));
    } catch {}
  }
}
