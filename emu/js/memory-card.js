// Keeps the PS2 memory cards in this browser. The core has them as normal files in its own file system,
// which only exists while the page is open.
import { makeZip, readZip } from './zip.js';

const ROOT = '/home/web_user/.local/share/Play Data Files/vfs/';
const CARDS = ['mc0', 'mc1'];
const SCAN_INTERVAL = 1000;
const QUIET_TIME = 1500; // games write many files for one save, wait until they are done
const MAX_SIZE = 32 * 1024 * 1024;

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export class MemoryCard {
  // onChange(error): something was saved, or couldn't be
  constructor(core, onChange) {
    this.FS = core.FS;
    this.onChange = onChange;
    this.db = null;
    this.kept = new Map(); // what the browser has: path -> "time:size", or "folder"
    this.saving = null;
    this.failed = false;
  }

  // Has to be done before the game starts
  async load() {
    const request = indexedDB.open('ps2-memory-cards', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'path' });
    this.db = await done(request);
    const files = await done(this.db.transaction('files').objectStore('files').getAll());
    // Folders come before what's inside of them
    files.sort((a, b) => (a.path < b.path ? -1 : 1));
    for (const file of files) this.write(file);
    this.kept = this.scan();
  }

  write({ path, data, time }) {
    const full = ROOT + path;
    if (!data) {
      if (!this.FS.analyzePath(full).exists) this.FS.mkdir(full);
      return;
    }
    this.FS.writeFile(full, data);
    this.FS.utime(full, time, time); // games show when a save was made
  }

  // Every file and folder of the cards, without reading what's inside
  scan() {
    const found = new Map();
    const visit = (folder) => {
      for (const name of this.FS.readdir(ROOT + folder)) {
        if (name === '.' || name === '..') continue;
        const path = `${folder}/${name}`;
        const { mode, mtime, size } = this.FS.stat(ROOT + path);
        if (this.FS.isDir(mode)) {
          found.set(path, 'folder');
          visit(path);
        } else {
          found.set(path, `${mtime.getTime()}:${size}`);
        }
      }
    };
    CARDS.forEach(visit);
    return found;
  }

  start() {
    const check = () => {
      if (this.isQuiet()) this.save();
    };
    setInterval(check, SCAN_INTERVAL);
    document.addEventListener('visibilitychange', check);
    addEventListener('pagehide', check);
  }

  // False while the game is still writing. Keeping half of a save would damage the previous one.
  isQuiet() {
    const latest = Math.max(0, ...[...this.scan().values()].map((state) => parseInt(state, 10) || 0));
    const age = Date.now() - latest;
    return age > QUIET_TIME || age < 0;
  }

  // Changes are kept all together or not at all
  save() {
    this.saving ??= this.saveChanges().finally(() => { this.saving = null; });
    return this.saving;
  }

  async saveChanges() {
    const now = this.scan();
    const changed = [...now].filter(([path, state]) => this.kept.get(path) !== state);
    const removed = [...this.kept.keys()].filter((path) => !now.has(path));
    if (!changed.length && !removed.length) return;
    try {
      const transaction = this.db.transaction('files', 'readwrite', { durability: 'strict' });
      const store = transaction.objectStore('files');
      for (const [path, state] of changed) store.put(this.read(path, state));
      for (const path of removed) store.delete(path);
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
      });
      this.kept = now;
      this.failed = false;
      navigator.storage?.persist?.().catch(() => {}); // ask not to be the first to go when space runs out
      this.onChange(null);
    } catch (err) {
      console.warn("Couldn't keep the memory card:", err);
      if (!this.failed) this.onChange(err); // it's tried again every second, but only say it once
      this.failed = true;
    }
  }

  read(path, state) {
    if (state === 'folder') return { path };
    return { path, data: this.FS.readFile(ROOT + path), time: parseInt(state, 10) };
  }

  // Before leaving the page on purpose
  async flush() {
    for (let i = 0; i < 30 && !this.isQuiet(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    await this.save();
  }

  // One for each folder at the top of the cards, which is how games keep their saves
  list() {
    const saves = new Map();
    for (const [path, state] of this.scan()) {
      const [card, folder] = path.split('/');
      const id = `${card}/${folder}`;
      const save = saves.get(id) ?? { id, title: folder, size: 0, time: 0 };
      if (state !== 'folder') {
        const [time, size] = state.split(':').map(Number);
        save.size += size;
        save.time = Math.max(save.time, time);
        if (path === `${id}/icon.sys`) save.title = this.title(path) || folder;
      }
      saves.set(id, save);
    }
    return [...saves.values()].sort((a, b) => b.time - a.time);
  }

  // The name that the PS2 shows for a save
  title(path) {
    const data = this.FS.readFile(ROOT + path);
    if (data.length < 260 || String.fromCharCode(...data.slice(0, 4)) !== 'PS2D') return '';
    const decode = (bytes) => {
      const end = bytes.indexOf(0);
      return new TextDecoder('shift_jis').decode(end < 0 ? bytes : bytes.slice(0, end));
    };
    const text = data.slice(0xc0, 0xc0 + 68);
    const secondLine = data[6] | (data[7] << 8);
    const lines = secondLine > 0 && secondLine < 68 && !text.slice(0, secondLine).includes(0)
      ? [text.slice(0, secondLine), text.slice(secondLine)] : [text];
    return lines.map(decode).join(' ').normalize('NFKC').replace(/\s+/g, ' ').trim();
  }

  export() {
    const files = [...this.scan()].map(([path, state]) => {
      const { data, time } = this.read(path, state);
      return data ? { name: path, data, time } : { name: `${path}/`, data: new Uint8Array(0), time: Date.now() };
    });
    return makeZip(files);
  }

  // Loads a file made by export(). Saves with the same name are replaced, after asking. The others stay.
  // Returns the number of saves, or null when the player changed their mind.
  async import(file, confirmReplace) {
    let entries;
    try {
      if (file.size > MAX_SIZE) throw new Error('too big');
      entries = await readZip(await file.arrayBuffer(), (name) => /(^|\/)mc[01]\/./.test(name), MAX_SIZE);
    } catch (err) {
      console.warn(err);
      throw new Error(`"${file.name}" isn't a saves file from this player, or it's damaged.`);
    }
    const files = new Map();
    for (const { name, data, time } of entries) {
      const parts = name.slice(name.search(/(^|\/)mc[01]\//)).split('/').filter(Boolean);
      if (parts.some((part) => part === '.' || part === '..')) continue;
      if (!name.endsWith('/')) files.set(parts.join('/'), { data, time });
      // Not every program that makes zip files adds the folders
      const folders = name.endsWith('/') ? parts : parts.slice(0, -1);
      for (let i = 2; i <= folders.length; i++) files.set(folders.slice(0, i).join('/'), {});
    }
    if (!files.size) throw new Error(`There are no PS2 saves in "${file.name}".`);

    const ids = new Set([...files.keys()].map((path) => path.split('/').slice(0, 2).join('/')));
    const replaced = this.list().filter((save) => ids.has(save.id));
    if (replaced.length && !(await confirmReplace(replaced))) return null;
    for (const { id } of replaced) this.remove(id);
    for (const path of [...files.keys()].sort()) this.write({ path, ...files.get(path) });
    await this.save();
    if (this.failed) throw new Error("Your browser didn't let the player keep these saves. They only last until you close the page.");
    return ids.size;
  }

  remove(path) {
    const full = ROOT + path;
    if (!this.FS.isDir(this.FS.stat(full).mode)) return this.FS.unlink(full);
    for (const name of this.FS.readdir(full)) if (name !== '.' && name !== '..') this.remove(`${path}/${name}`);
    this.FS.rmdir(full);
  }
}
