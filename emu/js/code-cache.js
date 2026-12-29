// Keeps the game code that the core translated, so that it doesn't have to do it again next time.
// Everything stays in this browser, separately for each game.
import { CORE_VERSION } from './version.js';

const MAX_SIZE = 128 * 1024 * 1024; // for each game
const SAVE_INTERVAL = 5000;

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = transaction.onerror = () => reject(transaction.error);
});

function openDatabase() {
  const request = indexedDB.open('ps2-code', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('parts', { autoIncrement: true }).createIndex('game', 'game');
  };
  return done(request);
}

export class CodeCache {
  constructor(core, game) {
    this.core = core;
    // Code made by another version of the core can't be used
    this.game = `${CORE_VERSION}:${game}`;
    this.size = 0;
    this.db = null;
    this.saving = false;
  }

  // Has to be done before the game starts. Never prevents it from starting.
  async load() {
    try {
      this.db = await openDatabase();
      const transaction = this.db.transaction('parts', 'readwrite');
      const store = transaction.objectStore('parts');

      const games = store.index('game');
      const oldVersions = IDBKeyRange.bound('', `${CORE_VERSION}:`, false, true);
      const newerThanThis = IDBKeyRange.lowerBound(`${CORE_VERSION};`); // ';' comes right after ':'
      for (const range of [oldVersions, newerThanThis]) {
        for (const key of await done(games.getAllKeys(range))) store.delete(key);
      }

      const keys = await done(games.getAllKeys(this.game));
      const parts = (await done(games.getAll(this.game))).map((part) => part.data);
      this.size = parts.reduce((total, part) => total + part.length, 0);
      if (!this.size) return;
      const code = new Uint8Array(this.size);
      let offset = 0;
      for (const part of parts) {
        code.set(part, offset);
        offset += part.length;
      }
      if (parts.length > 1) {
        // Each session adds many small parts, make a single one out of them
        for (const key of keys) store.delete(key);
        store.add({ game: this.game, data: code });
      }
      await finished(transaction);
      this.core.FS.writeFile('/work/code.bin', code);
      this.core.loadSavedCode('/work/code.bin');
      this.core.FS.unlink('/work/code.bin');
    } catch (err) {
      console.warn('Saved code is not available:', err);
    }
  }

  start() {
    setInterval(() => this.save(), SAVE_INTERVAL);
    document.addEventListener('visibilitychange', () => document.hidden && this.save());
    addEventListener('pagehide', () => this.save());
  }

  async save() {
    if (!this.db || this.saving || this.size > MAX_SIZE) return;
    const data = this.core.takeNewCode();
    if (!data.length) return;
    this.saving = true;
    try {
      const transaction = this.db.transaction('parts', 'readwrite');
      transaction.objectStore('parts').add({ game: this.game, data });
      await finished(transaction);
      this.size += data.length;
    } catch (err) {
      console.warn("Couldn't save code:", err); // storage is full, for example
      this.db = null;
    }
    this.saving = false;
  }
}
