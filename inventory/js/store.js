/*
 * store.js — the app's only data layer.
 *
 * Right now everything is saved in this browser (localStorage), so each
 * phone or computer keeps its own copy. To make devices share one inventory
 * later (Firebase, Supabase, your own API...), rewrite the functions in this
 * file and keep the same names. app.js never touches storage directly.
 *
 * Data shape:
 *   assets: { [assetId]: { tag, name, team, category, location, serial, brand,
 *                          notes, status, holder, due, outAt, outBy, loanId,
 *                          history: [...], createdAt, updatedAt } }
 *   loans:  { [loanId]:  { assetId, tag, item, team, outAt, outBy, due, noteOut,
 *                          inAt, inBy, cond, noteIn } }
 *   types:  { [typeId]:  { name, category, examples: [{ e: features, t: thumbnail, at }] } }
 *           (item types the photo recognizer has been taught)
 */
const Store = (() => {
  const KEY = 'rr-inventory-v1';
  const EMPTY = () => ({ assets: {}, loans: {}, types: {} });
  let data = EMPTY();
  const subs = new Set();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        data = { assets: d.assets || {}, loans: d.loans || {}, types: d.types || {} };
      }
    } catch (e) { console.warn('Could not read saved data', e); }
  }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch (e) { return false; }
  }
  function emit() { subs.forEach(fn => fn(data)); }

  load();
  // Another tab on the same device changed the data: reload it.
  addEventListener('storage', e => { if (e.key === KEY) { load(); emit(); } });

  return {
    mode: 'local', // 'local' = this device only

    /** Calls fn(data) now and after every change. Returns an unsubscribe function. */
    subscribe(fn) { subs.add(fn); fn(data); return () => subs.delete(fn); },

    /** Save one document (whole replace). */
    async put(collection, id, doc) {
      const prev = data[collection][id];
      data[collection][id] = doc;
      if (!persist()) { if (prev === undefined) delete data[collection][id]; else data[collection][id] = prev; throw new Error('Storage is full'); }
      emit();
    },

    /** Save many documents at once: [{collection, id, doc}]. */
    async putMany(items) {
      const backup = JSON.stringify(data);
      for (const { collection, id, doc } of items) data[collection][id] = doc;
      if (!persist()) { data = JSON.parse(backup); throw new Error('Storage is full'); }
      emit();
    },

    async remove(collection, id) {
      delete data[collection][id];
      persist(); emit();
    },

    newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); },

    /** Full backup as a JSON string. */
    exportAll() {
      return JSON.stringify({ app: 'rr-inventory', version: 1, exported: new Date().toISOString(), ...data }, null, 2);
    },

    /** Restore a backup. mode 'replace' wipes current data, 'merge' keeps it and overwrites matching ids. */
    async importAll(json, mode = 'merge') {
      const d = JSON.parse(json);
      if (!d || typeof d.assets !== 'object') throw new Error('Not an RR Inventory backup file');
      const next = mode === 'replace' ? EMPTY() : JSON.parse(JSON.stringify(data));
      Object.assign(next.assets, d.assets || {});
      Object.assign(next.loans, d.loans || {});
      Object.assign(next.types, d.types || {});
      const backup = data;
      data = next;
      if (!persist()) { data = backup; throw new Error('Storage is full'); }
      emit();
      return { assets: Object.keys(d.assets || {}).length, loans: Object.keys(d.loans || {}).length, types: Object.keys(d.types || {}).length };
    },

    async clearAll() { data = EMPTY(); persist(); emit(); },

    /** Rough size of the saved data in bytes (browsers allow about 5 MB). */
    bytesUsed() { try { return (localStorage.getItem(KEY) || '').length * 2; } catch (e) { return 0; } },
  };
})();
