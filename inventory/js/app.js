/*
 * app.js — screens and actions for RR Inventory.
 * Data goes through Store (js/store.js); camera scanning through Scanner (js/scanner.js).
 */
(() => {
'use strict';

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => ymd(new Date());
const plusDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const fmtD = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); if (!d) return s; return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: y !== new Date().getFullYear() ? 'numeric' : undefined }); };
const fmtT = t => t ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: new Date(t).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined, hour: 'numeric', minute: '2-digit' }) : '—';
const ls = { get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

const ST = { in: ['Available', 'ok'], out: ['Checked out', 'out'], repair: ['Needs repair', 'warn'], missing: ['Missing', 'bad'], retired: ['Retired', 'mute'] };
const ACT = { add: 'Added', out: 'Checked out', in: 'Checked in', repair: 'Marked needs repair', missing: 'Marked missing', retired: 'Retired', restore: 'Marked available', edit: 'Edited', import: 'Imported' };
const VIEWS = ['assets', 'out', 'log', 'setup', 'teach'];

// Team picker: every team number gets A–Z, skipping I, O and U. Edit these two lines to change the list.
const TEAM_NUMBERS = ['4610', '4611', '4612'];
const TEAM_LETTERS = 'ABCDEFGHJKLMNPQRSTVWXYZ';
const TEAMS = TEAM_NUMBERS.flatMap(n => [...TEAM_LETTERS].map(l => n + l));
const normTeam = v => { v = String(v || '').trim(); return /^\d{3,5}[a-z]?$/i.test(v) ? v.toUpperCase() : v; };

// Label mobile table cells with their column names (for the stacked phone layout).
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}).observe(document, { childList: true, subtree: true });

/* ---------- state ---------- */
let assets = new Map(), loans = new Map(), types = new Map();
let view = 'assets', filter = 'all', cat = '', loc = '', q = '', logF = 'all';
let openId = null, formOpen = false, scanMode = false;
let staff = ls.get('rr_staff');
const setStaff = n => { n = String(n || '').trim(); if (n) { staff = n; ls.set('rr_staff', n); } };

const overdue = a => a.status === 'out' && a.due && a.due < today();
const sorted = () => [...assets.entries()].sort((x, y) => String(x[1].tag).localeCompare(String(y[1].tag), undefined, { numeric: true }));
const appUrl = () => location.origin + location.pathname;

/* ---------- toast ---------- */
let tt;
function toast(msg, undoFn) {
  $('#tmsg').textContent = msg;
  const u = $('#tundo'); u.hidden = !undoFn;
  u.onclick = async () => { $('#toast').hidden = true; if (undoFn) { await undoFn(); toast('Undone'); } };
  $('#toast').hidden = false; clearTimeout(tt);
  tt = setTimeout(() => $('#toast').hidden = true, undoFn ? 7000 : 3500);
}

/* ---------- writes ---------- */
async function put(col, id, doc) {
  try { await Store.put(col, id, doc); return true; }
  catch (e) { toast(e.message === 'Storage is full' ? 'This device is out of storage space. Download a backup and remove old items.' : "Couldn't save. Try again."); return false; }
}
async function del(col, id) { try { await Store.remove(col, id); return true; } catch (e) { toast("Couldn't delete"); return false; } }
const save = (id, d) => put('assets', id, d);
function withHist(a, e) { const c = { ...a }; c.history = [{ t: Date.now(), ...e }, ...(a.history || [])].slice(0, 50); c.updatedAt = Date.now(); return c; }
async function change(id, data, msg) {
  const prev = assets.get(id);
  if (await save(id, data)) { toast(msg, prev ? () => save(id, prev) : () => del('assets', id)); return true; }
  return false;
}

/* ---------- rendering ---------- */
function counts() {
  let all = 0, i = 0, o = 0, od = 0, r = 0;
  for (const a of assets.values()) {
    if (a.status === 'retired') continue;
    all++; if (a.status === 'in') i++;
    if (a.status === 'out') { o++; if (overdue(a)) od++; }
    if (a.status === 'repair' || a.status === 'missing') r++;
  }
  $('#nAll').textContent = all; $('#nIn').textContent = i; $('#nOut').textContent = o; $('#nOd').textContent = od; $('#nRep').textContent = r;
}

function fillLists() {
  const cats = new Set(), locs = new Set(), teams = new Set(), st = new Set();
  for (const a of assets.values()) { if (a.category) cats.add(a.category); if (a.location) locs.add(a.location); if (a.team) teams.add(a.team); if (a.holder) teams.add(a.holder); }
  for (const l of loans.values()) { if (l.team) teams.add(l.team); if (l.outBy) st.add(l.outBy); if (l.inBy) st.add(l.inBy); }
  const opt = s => [...s].sort().map(v => `<option value="${esc(v)}">`).join('');
  $('#dlCat').innerHTML = opt(cats); $('#dlLoc').innerHTML = opt(locs); $('#dlTeam').innerHTML = opt(teams); $('#dlStaff').innerHTML = opt(st);
  const sel = (el, s, cur, all) => { el.innerHTML = `<option value="">${all}</option>` + [...s].sort().map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join(''); };
  sel($('#cat'), cats, cat, 'All categories'); sel($('#loc'), locs, loc, 'All locations');
}

function match(a) {
  if (cat && a.category !== cat) return false;
  if (loc && a.location !== loc) return false;
  if (q) { const s = q.toLowerCase(); if (![a.tag, a.name, a.serial, a.holder, a.team, a.category, a.location, a.brand, a.notes].some(v => v && String(v).toLowerCase().includes(s))) return false; }
  return true;
}

function rowHtml(id, a) {
  const [l, c] = ST[a.status] || ST.in; const od = overdue(a);
  const sub = [a.category, a.location, a.team ? 'Team: ' + a.team : ''].filter(Boolean).join(' · ');
  const who = a.status === 'out' ? `<span class="who${od ? ' od' : ''}">→ ${esc(a.holder || 'Someone')}${a.due ? ` · ${od ? 'overdue since' : 'due'} ${esc(fmtD(a.due))}` : ''}</span>` : '';
  return `<button class="row" data-id="${esc(id)}"><span><span class="tag">${esc(a.tag)}</span>${a.sample ? '<span class="smp">sample</span>' : ''}<br><span class="nm">${esc(a.name)}</span></span><span class="chip ${c}">${od ? 'Overdue' : l}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}${who}</button>`;
}

function emptyHtml() {
  if (!assets.size) return `<div class="empty"><b>No equipment yet</b>Add items one at a time, import your AssetTiger export, or load sample items to try things out.<div class="acts"><button class="btn pri" data-go="add">Add first item</button><button class="btn" data-go="setup">Import from AssetTiger</button><button class="btn" data-go="sample">Load sample items</button></div></div>`;
  return `<div class="empty"><b>Nothing matches</b>Try a different search or filter.<div class="acts"><button class="btn" data-go="clear">Clear filters</button></div></div>`;
}

function renderAssets() {
  let rows = sorted().filter(([, a]) => match(a));
  if (view === 'out') rows = rows.filter(([, a]) => a.status === 'out').sort((x, y) => (x[1].due || '9') < (y[1].due || '9') ? -1 : 1);
  else if (filter === 'all') rows = rows.filter(([, a]) => a.status !== 'retired' || q);
  else if (filter === 'in') rows = rows.filter(([, a]) => a.status === 'in');
  else if (filter === 'out') rows = rows.filter(([, a]) => a.status === 'out');
  else if (filter === 'overdue') rows = rows.filter(([, a]) => overdue(a));
  else if (filter === 'repair') rows = rows.filter(([, a]) => a.status === 'repair' || a.status === 'missing');
  if (view === 'out' && assets.size && !rows.length) return '<div class="empty"><b>Everything is checked in</b>Nothing is out right now.</div>';
  return rows.length ? `<div class="list">${rows.map(([id, a]) => rowHtml(id, a)).join('')}</div>` : emptyHtml();
}

const LOGHEAD = '<thead><tr><th>Tag</th><th>Item</th><th>Team</th><th>Date out</th><th>Out by</th><th>Date in</th><th>In by</th></tr></thead>';
function loanRows(list) {
  return list.map(([, l]) => {
    const a = assets.get(l.assetId); const od = !l.inAt && l.due && l.due < today();
    return `<tr><td><a data-id="${esc(l.assetId)}">${esc(l.tag)}</a></td><td>${esc(l.item || (a && a.name) || '')}</td><td><b>${esc(l.team)}</b></td><td>${esc(fmtT(l.outAt))}${l.due ? `<small>due ${esc(fmtD(l.due))}</small>` : ''}</td><td>${esc(l.outBy || '—')}</td><td>${l.inAt ? esc(fmtT(l.inAt)) + (l.cond === 'repair' ? '<small>needs repair</small>' : '') : `<span class="still${od ? ' od' : ''}">${od ? 'Overdue' : 'Still out'}</span>`}</td><td>${esc(l.inBy || '')}</td></tr>`;
  }).join('');
}
function renderLog() {
  let list = [...loans.entries()].sort((x, y) => (y[1].outAt || 0) - (x[1].outAt || 0));
  if (logF === 'open') list = list.filter(([, l]) => !l.inAt);
  if (logF === 'back') list = list.filter(([, l]) => l.inAt);
  if (q) { const s = q.toLowerCase(); list = list.filter(([, l]) => [l.tag, l.item, l.team, l.outBy, l.inBy].some(v => v && String(v).toLowerCase().includes(s))); }
  const tabs = `<div class="bar"><div class="tabs">${[['all', 'All'], ['open', 'Still out'], ['back', 'Returned']].map(([k, l]) => `<button data-lf="${k}" class="${logF === k ? 'on' : ''}">${l}</button>`).join('')}</div><button class="btn" data-x="expLog" style="margin-left:auto">Download log CSV</button></div>`;
  if (!list.length) return tabs + `<div class="empty"><b>No check-outs ${loans.size ? 'match' : 'yet'}</b>${loans.size ? 'Try a different filter.' : 'Tap Scan and point the camera at a barcode to check something out.'}</div>`;
  return tabs + `<table class="stack">${LOGHEAD}<tbody>${loanRows(list.slice(0, 400))}</tbody></table>${list.length > 400 ? '<p class="note">Showing the latest 400. Download the CSV for everything.</p>' : ''}`;
}

function renderSetup() {
  const smp = [...assets.values()].filter(a => a.sample).length;
  return `<div class="card warnc"><h2>Data is saved on this device only</h2><p>Each phone or computer keeps its own copy for now. Download a backup often, and use Restore to copy the inventory to another device. Clearing the browser's site data erases it.</p><div class="acts"><button class="btn pri" data-x="backup">Download backup</button><label class="btn">Restore backup<input type="file" id="restoreF" accept=".json,application/json" hidden></label></div></div>
  <div class="card"><h2>Your name</h2><p>Saved on this device and filled in as “Checked out by” and “Checked in by”. You can still change it on each scan.</p><form id="stf" style="display:flex;gap:10px"><input id="stIn" value="${esc(staff)}" placeholder="e.g. Mr. Polanco" list="dlStaff" aria-label="Your name"><button class="btn pri">Save</button></form></div>
  ${smp ? `<div class="card"><h2>Sample items</h2><p>${smp} sample items are here so you can try things out. Remove them, and their log entries, once you add your real equipment.</p><div class="acts"><button class="btn danger" data-x="clrS">Remove sample items</button></div></div>` : ''}
  <div class="card"><h2>Import from AssetTiger</h2><p>In AssetTiger, go to Reports → Asset Reports, export to Excel or CSV, then upload the file here (save Excel files as CSV first). Columns like Asset Tag ID, Description, Category, Location, Serial No, Status, Team and Assigned to are matched automatically. Items with a tag that already exists get updated, not duplicated.</p>
  <label class="btn blue">Choose CSV file<input type="file" id="csvF" accept=".csv,.txt,text/csv" hidden></label>
  <p style="margin:14px 0 6px">Or paste rows copied from a spreadsheet (include the header row):</p><textarea id="csvT" placeholder="Asset Tag ID,Description,Category,Team&#10;A0036,VEX V5 Controller,Electronics,4610A"></textarea>
  <div class="acts" style="margin-top:10px"><button class="btn" data-x="csvGo">Preview import</button></div><div id="imp"></div></div>
  <div class="card"><h2>Export &amp; labels</h2><p>Download items or the check-out log as CSV for Excel or Google Sheets, or print QR labels for items that don't have a barcode yet. The scanner reads these labels and your existing AssetTiger barcodes.</p>
  <div class="acts"><button class="btn" data-x="expC">Items CSV</button><button class="btn" data-x="expLog">Log CSV</button><button class="btn" data-x="labels">Print QR labels</button></div></div>
  <div class="card"><h2>Photo recognition</h2><p>Teach the app what each kind of equipment looks like, so a photo can tell a V5 Controller from a V5 Brain. ${types.size ? `${types.size} item type${types.size > 1 ? 's' : ''} taught so far.` : 'Nothing taught yet.'}</p><div class="acts"><button class="btn blue" data-go="teach">Teach item types</button></div></div>
  <div class="card"><h2>Install on your phone</h2><p>Open this site in Safari (iPhone) or Chrome (Android), then choose Share → Add to Home Screen, or ⋮ → Install app. It opens full screen like an app.</p></div>
  <div class="card"><h2>Start over</h2><p>Erase every item and the whole log on this device. Download a backup first.</p><div class="acts"><button class="btn danger" data-x="wipe">Erase all data on this device</button></div></div>`;
}

function render() {
  counts(); fillLists();
  document.querySelectorAll('nav [data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === (view === 'teach' ? 'setup' : view)));
  document.querySelectorAll('.stat').forEach(b => b.classList.toggle('on', view === 'assets' && b.dataset.f === filter && filter !== 'all'));
  $('#vt').textContent = { assets: filter === 'all' ? 'Items' : { in: 'Available', out: 'Checked out', overdue: 'Overdue', repair: 'Repair & missing' }[filter], out: 'Checked out', log: 'Check-out log', setup: 'Settings, backup & import', teach: 'Teach item types' }[view];
  const showF = view === 'assets' || view === 'out';
  $('#cat').hidden = !showF; $('#loc').hidden = !showF; $('#addB').hidden = view !== 'assets';
  const el = document.activeElement;
  if (el && $('#view').contains(el) && el.matches('input:not([type=file]),textarea')) return; // don't wipe a field being typed in
  $('#view').innerHTML = view === 'log' ? renderLog() : view === 'setup' ? renderSetup() : view === 'teach' ? renderTeach() : renderAssets();
}

/* ---------- sheet ---------- */
function openSheet(html, isForm) {
  hideCombo();
  $('#panel').innerHTML = '<div class="grab"></div>' + html;
  $('#sheet').hidden = false; formOpen = !!isForm; document.body.style.overflow = 'hidden';
  const f = $('#panel').querySelector('[autofocus]');
  if (f && matchMedia('(min-width:760px)').matches) f.focus();
}
function closeSheet() {
  if (camState) closeCamera();
  $('#sheet').hidden = true; openId = null; formOpen = false;
  if (!scanMode) document.body.style.overflow = '';
  if (location.hash && !VIEWS.includes(location.hash.slice(1))) history.replaceState(null, '', location.pathname);
  if (scanMode) resumeScan();
}
const head = (t, sub) => `<div class="ph"><div>${sub ? `<div class="tag">${sub}</div>` : ''}<h2>${t}</h2></div><button class="x" data-close aria-label="Close">×</button></div>`;
const kv = (k, v, full) => v ? `<div${full ? ' class="full"' : ''}><span>${k}</span><b>${esc(v)}</b></div>` : '';
function loanBox(a) {
  const od = overdue(a);
  return `<div class="loanbox${od ? ' od' : ''}"><span>Checked out to</span><b class="team">${esc(a.holder || 'Someone')}</b><span>${a.outAt ? 'Since ' + esc(fmtT(a.outAt)) : ''}${a.outBy ? ' · by ' + esc(a.outBy) : ''}${a.due ? ` · ${od ? '<b style="color:var(--red)">overdue</b>, was due' : 'due'} ${esc(fmtD(a.due))}` : ''}</span></div>`;
}

function showAsset(id) {
  const a = assets.get(id); if (!a) return; openId = id;
  const [l, c] = ST[a.status] || ST.in; const od = overdue(a);
  let big = a.status === 'in' ? `<button class="btn pri" data-a="checkout">Check out</button>` : a.status === 'out' ? `<button class="btn pri" data-a="checkin">Check in</button>` : `<button class="btn pri" data-a="restore">Mark available</button>`;
  const minor = [a.status !== 'repair' && a.status !== 'retired' ? '<button class="btn" data-a="repair">Needs repair</button>' : '', a.status !== 'missing' && a.status !== 'retired' ? '<button class="btn" data-a="missing">Missing</button>' : '', a.status !== 'retired' ? '<button class="btn" data-a="retire">Retire</button>' : '', '<button class="btn" data-a="edit">Edit details</button>', '<button class="btn danger" data-a="del">Delete</button>'].join('');
  const myLoans = [...loans.entries()].filter(([, x]) => x.assetId === id).sort((x, y) => (y[1].outAt || 0) - (x[1].outAt || 0)).slice(0, 10);
  openSheet(`${head(esc(a.name), esc(a.tag) + (a.sample ? ' <span class="smp">sample</span>' : ''))}
  <div style="margin-top:10px"><span class="chip ${od ? 'bad' : c}">${od ? 'Overdue' : l}</span></div>
  ${a.status === 'out' ? loanBox(a) : ''}
  <div class="kv">${kv('Assigned team', a.team || 'None')}${kv('Category', a.category)}${kv('Location', a.location)}${kv('Serial number', a.serial)}${kv('Brand / model', a.brand)}${kv('Notes', a.notes, 1)}</div>
  <div class="big">${big}</div><div class="minor">${minor}</div>
  ${myLoans.length ? `<h3>Check-out history</h3><table class="stack">${LOGHEAD}<tbody>${loanRows(myLoans)}</tbody></table>` : ''}
  <div class="qr"><div class="code" id="qrc"></div><div><p>QR label for this item. The Scan button reads it, and a phone camera opens this item.</p><button class="btn" data-a="copylink">Copy link</button></div></div>`);
  drawQR($('#qrc'), appUrl() + '#' + id, 112);
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
}
function drawQR(el, text, size) { if (!el || !window.QRCode) return; el.innerHTML = ''; try { new QRCode(el, { text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M }); } catch (e) {} }

function nextTag() { let n = 0; for (const a of assets.values()) { const m = /^RR-(\d+)$/i.exec(a.tag || ''); if (m) n = Math.max(n, +m[1]); } return 'RR-' + String(n + 1).padStart(4, '0'); }
function newId(tag) {
  let b = String(tag).trim().replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item-' + Date.now().toString(36);
  if (VIEWS.includes(b)) b += '-1';
  let id = b, i = 2; while (assets.has(id)) id = b + '-' + i++;
  return id;
}

function formAsset(id, preTag) {
  const a = id ? assets.get(id) : { tag: preTag || nextTag(), status: 'in' };
  const f = (n, l, v, x = '') => `<label for="f_${n}">${l}</label><input id="f_${n}" name="${n}" value="${esc(v || '')}" ${x}>`;
  openSheet(`${head(id ? 'Edit item' : 'Add item')}<form id="fa">${f('name', 'What is it? *', a.name, 'required autofocus placeholder="e.g. VEX V5 Controller"')}
  ${f('team', 'Assigned team', a.team, 'data-teams autocomplete="off" placeholder="Tap to pick a team"')}
  <div class="two"><div>${f('tag', 'Tag / barcode', a.tag)}</div><div>${f('serial', 'Serial number', a.serial)}</div></div>
  <div class="two"><div>${f('category', 'Category', a.category, 'list="dlCat" placeholder="e.g. Electronics"')}</div><div>${f('location', 'Location', a.location, 'list="dlLoc" placeholder="e.g. Cabinet A"')}</div></div>
  ${f('brand', 'Brand / model', a.brand)}
  <label for="f_notes">Notes</label><textarea id="f_notes" name="notes" rows="3">${esc(a.notes || '')}</textarea>
  <div class="fa"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">${id ? 'Save changes' : 'Add item'}</button></div></form>`, true);
  $('#fa').onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target)); for (const k in d) d[k] = String(d[k]).trim();
    if (!d.name) return; if (!d.tag) d.tag = nextTag(); d.team = normTeam(d.team);
    const dup = [...assets].find(([oid, x]) => oid !== id && String(x.tag).toLowerCase() === d.tag.toLowerCase());
    if (dup) { toast(`Tag ${d.tag} is already used by ${dup[1].name}`); return; }
    if (id) { const c = withHist({ ...a, ...d }, { act: 'edit', who: staff }); if (await change(id, c, 'Saved')) showAsset(id); }
    else { const nid = newId(d.tag); const c = withHist({ ...d, status: 'in', holder: '', due: '', createdAt: Date.now() }, { act: 'add', who: staff }); if (await change(nid, c, 'Added ' + d.name)) { if (scanMode) actionSheet(nid); else showAsset(nid); } }
  };
}

/* ---------- team picker ---------- */
let combo = null;
function otherTeams() {
  const s = new Set();
  for (const a of assets.values()) { if (a.team) s.add(a.team); if (a.holder) s.add(a.holder); }
  for (const l of loans.values()) if (l.team) s.add(l.team);
  TEAMS.forEach(t => s.delete(t));
  return [...s].sort();
}
function fillCombo() {
  if (!combo) return;
  const cur = combo.inp.value.trim().toUpperCase();
  const s = cur.replace(/^TEAM\s*/, '');
  const btn = (t, label) => `<button type="button" role="option" data-team="${esc(t)}" class="${t.toUpperCase() === cur ? 'on' : ''}">${esc(label)}</button>`;
  let html = '';
  for (const n of TEAM_NUMBERS) {
    const list = TEAMS.filter(t => t.startsWith(n) && t.includes(s));
    if (list.length) html += `<div class="cg"><span>${n}</span><div class="cgrid">${list.map(t => btn(t, t.slice(n.length))).join('')}</div></div>`;
  }
  const extra = otherTeams().filter(t => t.toUpperCase().includes(s));
  if (extra.length) html += `<div class="cg"><span>Other teams used before</span><div class="cgrid wide">${extra.map(t => btn(t, t)).join('')}</div></div>`;
  combo.box.innerHTML = html;
  combo.box.hidden = !html;
}
function hideCombo() { if (combo) { combo.box.remove(); combo = null; } }
document.addEventListener('focusin', e => {
  const inp = e.target;
  if (!inp.matches || !inp.matches('input[data-teams]')) return;
  if (combo && combo.inp === inp) return;
  hideCombo();
  const box = document.createElement('div'); box.className = 'combo'; box.setAttribute('role', 'listbox');
  box.addEventListener('pointerdown', ev => ev.preventDefault()); // keep the field focused while tapping
  box.addEventListener('click', ev => {
    const b = ev.target.closest('[data-team]'); if (!b) return;
    inp.value = b.dataset.team; hideCombo(); inp.blur();
  });
  inp.after(box); combo = { inp, box }; fillCombo();
});
document.addEventListener('input', e => { if (combo && e.target === combo.inp) fillCombo(); });
document.addEventListener('focusout', e => { if (combo && e.target === combo.inp) setTimeout(() => { if (combo && document.activeElement !== combo.inp) hideCombo(); }, 150); });

/* ---------- check out / check in ---------- */
function actionSheet(id) {
  const a = assets.get(id); if (!a) return; openId = id;
  const sub = esc(a.tag) + (a.sample ? ' <span class="smp">sample</span>' : '');
  if (a.status === 'out') {
    openSheet(`${head(esc(a.name), sub)}<span class="mode i">CHECK IN</span>${loanBox(a)}<form id="fi">
    <label for="i_by">Checked in by *</label><input id="i_by" name="by" list="dlStaff" required value="${esc(staff)}" placeholder="Your name">
    <label>Condition</label><div class="seg"><label><input type="radio" name="cond" value="in" checked><span>Good</span></label><label><input type="radio" name="cond" value="repair"><span>Needs repair</span></label></div>
    <label for="i_loc">Put back in</label><input id="i_loc" name="location" list="dlLoc" value="${esc(a.location || '')}">
    <label for="i_note">Note</label><input id="i_note" name="note" placeholder="Optional, e.g. missing one cable">
    <div class="fa"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Check in</button></div></form>`, true);
    $('#fi').onsubmit = e => { e.preventDefault(); doCheckin(id, Object.fromEntries(new FormData(e.target))); };
    return;
  }
  if (a.status !== 'in') {
    const [l] = ST[a.status];
    openSheet(`${head(esc(a.name), sub)}<p>This item is marked <b>${esc(l)}</b>, so it can't be checked out yet.</p><div class="fa"><button class="btn" data-a="open">Open item</button><button class="btn pri" data-a="restore">Mark available</button></div>`, true);
    return;
  }
  openSheet(`${head(esc(a.name), sub)}<span class="mode o">CHECK OUT</span>${a.team ? `<p style="margin:10px 0 0">Assigned to <b>${esc(a.team)}</b></p>` : ''}<form id="fc">
  <label for="c_to">Team taking it *</label><input id="c_to" name="team" data-teams autocomplete="off" required value="${esc(a.team || '')}" placeholder="Tap to pick, e.g. 4610A" ${a.team ? '' : 'autofocus'}>
  <label for="c_by">Checked out by *</label><input id="c_by" name="by" list="dlStaff" required value="${esc(staff)}" placeholder="Your name">
  <label>Due back</label><div class="seg">${[['Today', today()], ['1 week', plusDays(7)], ['2 weeks', plusDays(14)], ['None', '']].map(([l, v], i) => `<label><input type="radio" name="dq" value="${v}"${i === 3 ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>
  <label for="c_due">Or pick a date</label><input id="c_due" name="due" type="date">
  <label for="c_note">Note</label><input id="c_note" name="note" placeholder="Optional, e.g. for Saturday's tournament">
  <div class="fa"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Check out</button></div></form>`, true);
  $('#fc').addEventListener('change', e => { if (e.target.name === 'dq') $('#c_due').value = e.target.value; });
  $('#fc').onsubmit = e => { e.preventDefault(); doCheckout(id, Object.fromEntries(new FormData(e.target))); };
}

function lock() { const b = $('#panel button.pri'); if (b) { b.disabled = true; b.textContent = 'Saving…'; } }

async function doCheckout(id, d) {
  const a = assets.get(id); const team = normTeam(d.team), by = String(d.by || '').trim();
  if (!team || !by) return; setStaff(by); lock();
  const now = Date.now(), lid = Store.newId();
  const loan = { assetId: id, tag: a.tag, item: a.name, team, outAt: now, outBy: by, due: d.due || '', noteOut: String(d.note || '').trim(), inAt: 0, inBy: '', cond: '', noteIn: '' };
  if (a.sample) loan.sample = true;
  const c = withHist({ ...a, status: 'out', holder: team, due: loan.due, outAt: now, outBy: by, loanId: lid }, { act: 'out', to: team, note: loan.noteOut, who: by });
  try { await Store.putMany([{ collection: 'loans', id: lid, doc: loan }, { collection: 'assets', id, doc: c }]); }
  catch (e) { toast("Couldn't save. This device may be out of space."); return actionSheet(id); }
  doneSheet('Checked out', `${a.name} → ${team}`, async () => { await Store.putMany([{ collection: 'assets', id, doc: a }]); await del('loans', lid); });
}

async function doCheckin(id, d) {
  const a = assets.get(id); const by = String(d.by || '').trim();
  if (!by) return; setStaff(by); lock();
  const now = Date.now(), note = String(d.note || '').trim();
  let lid = a.loanId && loans.has(a.loanId) ? a.loanId : null; const prevLoan = lid ? loans.get(lid) : null;
  if (!lid) lid = Store.newId();
  const loan = { ...(prevLoan || { assetId: id, tag: a.tag, item: a.name, team: a.holder || '', outAt: a.outAt || 0, outBy: a.outBy || '', due: a.due || '', noteOut: '' }), inAt: now, inBy: by, cond: d.cond, noteIn: note };
  if (a.sample) loan.sample = true;
  let c = withHist({ ...a, status: 'in', holder: '', due: '', outAt: 0, outBy: '', loanId: '', location: String(d.location || '').trim() || a.location || '' }, { act: 'in', note, who: by });
  if (d.cond === 'repair') c = withHist({ ...c, status: 'repair' }, { act: 'repair', note, who: by });
  try { await Store.putMany([{ collection: 'loans', id: lid, doc: loan }, { collection: 'assets', id, doc: c }]); }
  catch (e) { toast("Couldn't save. This device may be out of space."); return actionSheet(id); }
  doneSheet(d.cond === 'repair' ? 'Checked in, needs repair' : 'Checked in', `${a.name} from ${loan.team || 'team'}`, async () => {
    const items = [{ collection: 'assets', id, doc: a }]; if (prevLoan) items.push({ collection: 'loans', id: lid, doc: prevLoan });
    await Store.putMany(items); if (!prevLoan) await del('loans', lid);
  });
}

function doneSheet(title, msg, undoFn) {
  openId = null; beep(1320);
  openSheet(`<div class="done"><div class="ok"><svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="m5 12 5 5 9-10"/></svg></div><h2>${esc(title)}</h2><p>${esc(msg)}</p></div>
  <div class="fa"><button class="btn" data-x="doneClose">Done</button><button class="btn pri" data-x="scanNext">Scan next</button></div><p style="text-align:center;margin:12px 0 0"><button class="btn" id="undoB" style="min-height:40px;font-size:14px">Undo</button></p>`, true);
  $('#undoB').onclick = async () => { await undoFn(); toast('Undone'); closeSheet(); };
}

/* ---------- scanning ---------- */
let audio = null;
function beep(freq = 980) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + 0.09);
  } catch (e) {}
  try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
}

async function openScanner() {
  scanMode = true; document.body.style.overflow = 'hidden';
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {} // unlock sound on this tap
  $('#scanner').hidden = false; $('#sErr').hidden = true; $('#sMsg').textContent = 'Starting camera…';
  try {
    await Scanner.start($('#video'), onScanned);
    $('#sMsg').textContent = 'Point the camera at the barcode';
    $('#sTorch').hidden = !Scanner.hasTorch();
  } catch (e) {
    let msg = e.message || 'The camera could not start.';
    if (e.name === 'NotAllowedError') msg = 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.';
    else if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') msg = 'No camera was found on this device.';
    else if (e.name === 'NotReadableError') msg = 'Another app is using the camera. Close it and try again.';
    $('#sErr').innerHTML = `<b>Camera unavailable</b><p>${esc(msg)}</p><p>You can still take a photo of the barcode or type the tag below.</p>`;
    $('#sErr').hidden = false; $('#sMsg').textContent = '';
  }
}
function closeScanner() {
  scanMode = false; Scanner.stop();
  $('#scanner').hidden = true; $('#sTorch').classList.remove('on');
  if ($('#sheet').hidden) document.body.style.overflow = '';
}
function resumeScan() { if (scanMode && Scanner.active) { $('#sMsg').textContent = 'Point the camera at the barcode'; Scanner.resume(); } }

function onScanned(code) {
  beep(); const box = $('#sbox'); box.classList.add('hit'); setTimeout(() => box.classList.remove('hit'), 500);
  $('#sMsg').textContent = 'Read ' + code;
  handleCode(code);
}

function findCode(raw) {
  let t = String(raw || '').trim(); if (!t) return null;
  if (t.includes('#')) t = t.split('#').pop();
  try { t = decodeURIComponent(t).trim(); } catch (e) {}
  const s = t.toLowerCase();
  if (assets.has(t)) return t;
  for (const [id, a] of assets) if (String(a.tag).toLowerCase() === s) return id;
  for (const [id, a] of assets) if (a.serial && String(a.serial).toLowerCase() === s) return id;
  return null;
}
function handleCode(raw) {
  if (scanMode) Scanner.pause();
  const id = findCode(raw); if (id) return actionSheet(id);
  let t = String(raw).trim(); if (t.includes('#')) t = t.split('#').pop();
  openSheet(`${head('Not in the inventory')}<p>Scanned <b>${esc(t)}</b>, but no item has that tag yet.</p><div class="fa"><button class="btn" data-close>Scan again</button><button class="btn pri" id="addScanned">Add as new item</button></div>`, true);
  $('#addScanned').onclick = () => startIdentify({ tag: t });
}
function typeTagSheet() {
  if (scanMode) Scanner.pause();
  openSheet(`${head('Type a tag')}<form id="man"><label for="m_t">Tag on the label</label><div style="display:flex;gap:8px"><input id="m_t" placeholder="e.g. A0036" autocapitalize="characters" autocomplete="off" autofocus><button class="btn blue">Go</button></div></form>`, true);
  setTimeout(() => $('#m_t') && $('#m_t').focus(), 50);
  $('#man').onsubmit = e => { e.preventDefault(); const v = $('#m_t').value.trim(); if (v) handleCode(v); };
}

$('#sClose').onclick = closeScanner;
$('#sType').onclick = typeTagSheet;
$('#sPhoto').onclick = () => { const c = $('#cam'); c.value = ''; c.click(); };
$('#sTorch').onclick = async () => { const on = !$('#sTorch').classList.contains('on'); if (await Scanner.setTorch(on)) $('#sTorch').classList.toggle('on', on); };
$('#cam').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  if (scanMode) Scanner.pause();
  openSheet(`<div class="spin"></div><p style="text-align:center;margin:0 0 18px">Reading code…</p>`, true);
  let code = null; try { code = await Scanner.decodeImage(f); } catch (err) {}
  if (code) { beep(); handleCode(code); }
  else openSheet(`${head("Couldn't read a code")}<p>No barcode or QR code was found in that photo. Get close so the code fills most of the picture, with good light.</p><div class="fa"><button class="btn" data-close>Close</button><button class="btn pri" data-x="typeTag">Type the tag</button></div>`, true);
});

/* ---------- item actions ---------- */
async function act(a, id) {
  const it = assets.get(id); if (!it) return;
  if (a === 'checkout' || a === 'checkin') return actionSheet(id);
  if (a === 'edit') return formAsset(id);
  if (a === 'open') return showAsset(id);
  if (a === 'copylink') { try { await navigator.clipboard.writeText(appUrl() + '#' + id); toast('Link copied'); } catch (e) { toast("Couldn't copy"); } return; }
  if (a === 'del') {
    openSheet(`${head('Delete item?')}<p>${esc(it.name)} will be removed. Its check-out log entries stay. You can undo right after.</p><div class="fa"><button class="btn" data-close>Cancel</button><button class="btn red" id="ok">Delete</button></div>`, true);
    $('#ok').onclick = async () => { const prev = it; if (await del('assets', id)) { closeSheet(); toast('Deleted', () => save(id, prev)); } };
    return;
  }
  const map = { repair: ['repair', 'repair'], missing: ['missing', 'missing'], retire: ['retired', 'retired'], restore: ['in', 'restore'] };
  const [st, ac] = map[a] || []; if (!st) return;
  if (it.status === 'out') return toast('Check it in first');
  const c = withHist({ ...it, status: st, holder: '', due: '' }, { act: ac, who: staff });
  if (await change(id, c, ACT[ac])) { if (scanMode && a === 'restore') actionSheet(id); else showAsset(id); }
}

/* ---------- import / export ---------- */
function parseCSV(t) {
  t = t.replace(/^﻿/, '');
  if (!t.includes(',') && t.includes('\t')) return t.split(/\r?\n/).filter(l => l.trim()).map(l => l.split('\t'));
  const rows = []; let row = [], f = '', qd = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (qd) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else qd = false; } else f += c; }
    else if (c === '"') qd = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim()));
}
const COLS = [['tag', /asset.?tag|tag.?id|^tag$|asset.?id|asset.?#|asset.?no|barcode/i], ['name', /description|^name$|item.?name|^item$|asset.?name/i], ['team', /team/i], ['category', /category|^type$/i], ['location', /location|room/i], ['site', /^site/i], ['serial', /serial/i], ['brand', /brand|make|manufacturer/i], ['model', /model/i], ['status', /status/i], ['holder', /assigned|checked.?out.?to|^person|holder/i], ['due', /due/i], ['notes', /note|comment/i]];
function mapStatus(s, holder) { s = String(s || '').toLowerCase(); if (/repair|broken|damag/.test(s)) return 'repair'; if (/lost|missing/.test(s)) return 'missing'; if (/dispos|retire|sold|donat/.test(s)) return 'retired'; if (/check|out|assign|lease/.test(s)) return 'out'; if (!s && holder) return 'out'; return 'in'; }
function toYmd(s) { if (!s) return ''; const d = new Date(s); return isNaN(d) ? '' : ymd(d); }
let pending = null;
function preview(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) { $('#imp').innerHTML = '<p class="note">Need a header row and at least one item row.</p>'; return; }
  const hdr = rows[0].map(h => String(h).trim()); const idx = {};
  hdr.forEach((h, i) => { for (const [k, re] of COLS) if (!(k in idx) && re.test(h)) { idx[k] = i; break; } });
  if (!('name' in idx) && !('tag' in idx)) { $('#imp').innerHTML = "<p class=\"note\">Couldn't find a Description/Name or Asset Tag column.</p>"; return; }
  const g = (r, k) => k in idx ? String(r[idx[k]] ?? '').trim() : '';
  pending = rows.slice(1).map(r => { const holder = g(r, 'holder'); return { tag: g(r, 'tag'), name: g(r, 'name') || g(r, 'tag'), team: g(r, 'team'), category: g(r, 'category'), location: g(r, 'location') || g(r, 'site'), serial: g(r, 'serial'), brand: [g(r, 'brand'), g(r, 'model')].filter(Boolean).join(' '), notes: g(r, 'notes'), status: mapStatus(g(r, 'status'), holder), holder, due: toYmd(g(r, 'due')) }; }).filter(x => x.name);
  const byTag = new Map([...assets].map(([id, a]) => [String(a.tag).toLowerCase(), id]));
  const upd = pending.filter(p => p.tag && byTag.has(p.tag.toLowerCase())).length;
  $('#imp').innerHTML = `<p style="margin:14px 0 6px;color:var(--ink)"><b>${pending.length} items found</b> · ${pending.length - upd} new, ${upd} updates</p><p class="note">Matched columns: ${esc(Object.keys(idx).map(k => k + ' ← “' + hdr[idx[k]] + '”').join(', '))}</p><div class="acts" style="margin-top:10px"><button class="btn pri" data-x="impGo">Import ${pending.length} items</button></div>`;
}
async function runImport() {
  if (!pending) return;
  const byTag = new Map([...assets].map(([id, a]) => [String(a.tag).toLowerCase(), id]));
  const taken = new Set(assets.keys()); const items = [];
  for (const p of pending) {
    if (!p.tag) p.tag = nextTag();
    const ex = byTag.get(p.tag.toLowerCase()); const base = ex ? assets.get(ex) : { createdAt: Date.now() };
    const clean = Object.fromEntries(Object.entries(p).filter(([k, v]) => v || k === 'status'));
    if (clean.status !== 'out') { clean.holder = ''; clean.due = ''; }
    let id = ex;
    if (!id) { let b = newId(p.tag), i = 2, c = b; while (taken.has(c)) c = b + '-' + i++; id = c; taken.add(id); }
    byTag.set(p.tag.toLowerCase(), id);
    items.push({ collection: 'assets', id, doc: withHist({ ...base, ...clean }, { act: 'import', who: staff }) });
  }
  try { await Store.putMany(items); $('#imp').innerHTML = `<p style="margin-top:12px;color:var(--gink)"><b>Imported ${items.length} items.</b></p>`; }
  catch (e) { $('#imp').innerHTML = `<p style="margin-top:12px;color:var(--red)"><b>Import failed:</b> this device ran out of storage space.</p>`; }
  pending = null;
}

const csvCell = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const when = t => t ? new Date(t).toLocaleString() : '';
function itemsCSV() {
  const h = ['Tag', 'What it is', 'Assigned team', 'Category', 'Location', 'Status', 'Checked out to', 'Date out', 'Checked out by', 'Due', 'Serial', 'Brand / model', 'Notes'];
  return [h.join(','), ...sorted().map(([, a]) => [a.tag, a.name, a.team, a.category, a.location, (ST[a.status] || ST.in)[0], a.holder, a.status === 'out' ? when(a.outAt) : '', a.status === 'out' ? a.outBy : '', a.due, a.serial, a.brand, a.notes].map(csvCell).join(','))].join('\n');
}
function logCSV() {
  const h = ['Tag', 'What it is', 'Team', 'Date out', 'Checked out by', 'Due', 'Date in', 'Checked in by', 'Condition', 'Note out', 'Note in'];
  return [h.join(','), ...[...loans.values()].sort((x, y) => (y.outAt || 0) - (x.outAt || 0)).map(l => [l.tag, l.item, l.team, when(l.outAt), l.outBy, l.due, l.inAt ? when(l.inAt) : 'Still out', l.inBy, l.cond === 'repair' ? 'Needs repair' : l.inAt ? 'Good' : '', l.noteOut, l.noteIn].map(csvCell).join(','))].join('\n');
}
function download(filename, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function printLabels() {
  const tmp = document.createElement('div'); tmp.style.cssText = 'position:absolute;left:-9999px'; document.body.appendChild(tmp);
  const html = sorted().filter(([, a]) => a.status !== 'retired').map(([id, a]) => {
    drawQR(tmp, appUrl() + '#' + id, 256); const cv = tmp.querySelector('canvas'); const src = cv ? cv.toDataURL() : '';
    return `<div class="lbl"><img src="${src}" alt=""><div><b>${esc(a.tag)}</b><span>${esc(a.name)}</span><i>Robot Revolution</i></div></div>`;
  }).join('');
  tmp.remove();
  if (!html) return toast('No items to label');
  $('#printArea').innerHTML = html;
  setTimeout(() => window.print(), 100);
}
function loadSamples() {
  const now = Date.now(), H = 3600e3, D = 24 * H;
  const mk = (tag, name, category, location, team, extra = {}) => ({ collection: 'assets', id: tag, doc: { tag, name, category, location, team, serial: '', brand: 'VEX', notes: '', status: 'in', holder: '', due: '', sample: true, createdAt: now - 30 * D, updatedAt: now - 30 * D, history: [{ t: now - 30 * D, act: 'add' }], ...extra } });
  const items = [
    mk('A0036', 'VEX V5 Controller', 'Electronics', 'Cabinet A', '4610A', { serial: '22163AG' }),
    mk('RR-0001', 'VEX V5 Robot Brain', 'Electronics', 'Cabinet A', '4610A'),
    mk('RR-0002', 'VEX V5 Battery', 'Electronics', 'Charging shelf', '4610A', { status: 'out', holder: '4610A', due: plusDays(-3), outAt: now - 6 * D, outBy: 'Mr. Polanco', loanId: 'sample-l2' }),
    mk('RR-0003', 'VEX V5 Controller', 'Electronics', 'Cabinet A', '4611B', { status: 'out', holder: '4611B', due: plusDays(7), outAt: now - 2 * H, outBy: 'Ms. Rivera', loanId: 'sample-l3' }),
    mk('RR-0004', 'VEX IQ Competition Kit', 'Kits', 'Shelf 2', '', { status: 'repair', notes: 'Missing 2 small wheels' }),
    mk('RR-0005', 'VEX V5 Smart Motor (11W)', 'Motors', 'Bin 4', ''),
  ];
  const L = (id, assetId, item, team, outAt, outBy, due, inAt = 0, inBy = '') => ({ collection: 'loans', id, doc: { assetId, tag: assetId, item, team, outAt, outBy, due, noteOut: '', inAt, inBy, cond: inAt ? 'in' : '', noteIn: '', sample: true } });
  items.push(L('sample-l2', 'RR-0002', 'VEX V5 Battery', '4610A', now - 6 * D, 'Mr. Polanco', plusDays(-3)));
  items.push(L('sample-l3', 'RR-0003', 'VEX V5 Controller', '4611B', now - 2 * H, 'Ms. Rivera', plusDays(7)));
  items.push(L('sample-l1', 'A0036', 'VEX V5 Controller', '4610A', now - 9 * D, 'Ms. Rivera', '', now - 8 * D, 'Mr. Polanco'));
  Store.putMany(items).then(() => toast('Sample items loaded')).catch(() => toast("Couldn't load samples"));
}

/* ---------- add by photo (identify) ---------- */
const CAMERA_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
let idf = null;
const typeList = () => [...types.entries()].map(([id, t]) => ({ id, ...t, examples: t.examples || [] })).sort((a, b) => a.name.localeCompare(b.name));
const safeImg = u => (typeof u === 'string' && u.startsWith('data:image/')) ? esc(u) : '';

function startIdentify(preset) {
  idf = { preset, photos: [], typeId: '', dirty: new Set(), src: {}, autoType: '' };
  openSheet(`${head('Add item')}
  <div class="stepper"><span class="on">1 Device</span><span>2 Barcode</span><span>3 Details</span></div>
  <h3 style="font-size:19px;margin:14px 0 4px">Take a photo of the device</h3>
  <p style="margin:0 0 14px;color:var(--mute)">Show the whole item, like the front of the controller. The app uses it to work out what the item is.</p>
  ${preset.tag ? `<p>Tag <b>${esc(preset.tag)}</b> will be used.</p>` : ''}
  <div class="big"><button type="button" class="btn pri" data-cam="device" data-chain="1">${CAMERA_SVG}Open camera</button><label class="btn">Choose photo<input type="file" data-role="device" accept="image/*" hidden></label></div>
  <p style="text-align:center;margin:10px 0 0"><button class="btn" id="idManual" style="min-height:40px;font-size:14px">Skip photos and type it in</button></p>`, true);
  bindIdInputs();
  $('#idManual').onclick = () => formAsset(null, preset.tag);
  openCamera('device', true);
}
function bindIdInputs() {
  for (const el of document.querySelectorAll('#panel input[type=file][data-role]')) {
    el.onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addIdPhoto(fs[0], el.dataset.role); };
  }
}

function renderIdentify() {
  const f = (n, l, x = '') => `<label for="id_${n}">${l} <span class="hint" id="h_${n}"></span></label><input id="id_${n}" name="${n}" ${x}>`;
  openSheet(`${head('Add item')}
  <div id="idSteps"></div>
  <p class="idstep" id="idStep"></p>
  <div id="idGuess"></div><div id="idExisting"></div>
  <form id="idForm" autocomplete="off">
   <label for="idType">Item type <span class="hint" id="h_type"></span></label>
   <select id="idType"></select>
   <input id="idNewType" placeholder="Name of the new item type, e.g. VEX V5 Controller" hidden style="margin-top:8px">
   ${f('team', 'Assigned team', 'data-teams placeholder="Tap to pick a team"')}
   ${f('name', 'What is it? *', 'required placeholder="e.g. VEX V5 Controller"')}
   <div class="two"><div>${f('tag', 'Tag / barcode', 'placeholder="From the barcode"')}</div><div>${f('serial', 'Serial number', 'placeholder="Under the barcode" autocapitalize="characters"')}</div></div>
   <div id="idCrop"></div>
   <div class="two"><div>${f('category', 'Category', 'list="dlCat" placeholder="e.g. Electronics"')}</div><div>${f('location', 'Location', 'list="dlLoc" placeholder="e.g. Cabinet A"')}</div></div>
   ${f('brand', 'Brand / model')}
   <label for="id_notes">Notes</label><textarea id="id_notes" name="notes" rows="2"></textarea>
   <label class="chk"><input type="checkbox" id="idTeach" checked><span id="idTeachLbl">Use these photos to teach the item type</span></label>
   <div class="fa"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri" id="idSave">Add item</button></div>
  </form>`, true);
  fillTypeSelect();
  $('#idForm').addEventListener('input', e => { if (e.target.name) idf.dirty.add(e.target.name); if (e.target.name === 'tag') idCheckExisting(); });
  $('#idType').onchange = () => { idf.dirty.add('type'); applyType($('#idType').value); };
  $('#idForm').onsubmit = e => { e.preventDefault(); saveIdentify(); };
  if (idf.preset.tag) setIdField('tag', idf.preset.tag, 'scanned');
  idUpdate();
}
function fillTypeSelect() {
  const sel = $('#idType'); if (!sel) return;
  const cur = sel.value || idf.typeId;
  sel.innerHTML = `<option value="">${types.size ? 'Choose…' : 'No types taught yet: choose New'}</option>` + typeList().map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('') + '<option value="__new">+ New item type…</option>';
  sel.value = cur;
}
function applyType(id) {
  idf.typeId = id;
  $('#idNewType').hidden = id !== '__new';
  if (id === '__new') { $('#idNewType').focus(); }
  const t = types.get(id);
  if (t) { setIdField('name', t.name, '', true); setIdField('category', t.category || '', '', true); }
  idTeachLabel();
}
function idTeachLabel() {
  const t = types.get(idf.typeId); const n = idf.photos.filter(p => p.role === 'device' && p.embedding).length;
  const lbl = $('#idTeachLbl'); if (!lbl) return;
  lbl.textContent = idf.typeId === '__new' ? `Teach the new type with ${n === 1 ? 'this photo' : 'these ' + n + ' photos'}` : t ? `Use ${n === 1 ? 'this photo' : 'these photos'} to teach “${t.name}” (${(t.examples || []).length} so far)` : 'Use these photos to teach the item type';
  $('#idTeach').closest('.chk').hidden = !n;
}
function setIdField(name, value, src, soft) {
  const el = $('#id_' + name); if (!el || idf.dirty.has(name)) return;
  if (soft && el.value && el.value !== value && idf.src[name] !== 'type') return;
  el.value = value; idf.src[name] = soft ? 'type' : src;
  const h = $('#h_' + name); if (h) h.textContent = src ? ({ scanned: 'scanned', barcode: 'barcode', photo: 'check it' }[src] || '') : '';
  if (name === 'tag') idCheckExisting();
}
function idCheckExisting() {
  const box = $('#idExisting'); if (!box) return;
  const tag = $('#id_tag').value.trim(); const id = tag ? findCode(tag) : null; idf.existing = id;
  if (!id) { box.innerHTML = ''; $('#idSave').textContent = 'Add item'; return; }
  const a = assets.get(id);
  box.innerHTML = `<div class="loanbox"><span>Already in the inventory</span><b class="team" style="font-size:18px">${esc(a.tag)} · ${esc(a.name)}</b><span>Saving updates this item with what you see below.</span></div>`;
  $('#idSave').textContent = 'Update item';
  for (const k of ['name', 'category', 'location', 'team', 'serial', 'brand', 'notes']) {
    const el = $('#id_' + k); if (el && !el.value && a[k]) { el.value = a[k]; idf.src[k] = 'existing'; }
  }
}
function idGuess() {
  const ems = idf.photos.filter(p => p.role === 'device' && p.embedding).map(p => p.embedding);
  if (!ems.length || !types.size) return [];
  const tl = typeList(), sum = new Map(), sim = new Map();
  for (const e of ems) for (const r of Vision.classify(e, tl)) { sum.set(r.typeId, (sum.get(r.typeId) || 0) + r.score / ems.length); sim.set(r.typeId, Math.max(sim.get(r.typeId) || 0, r.sim)); }
  return [...sum].map(([id, sc]) => ({ id, name: types.get(id).name, score: sc, sim: sim.get(id) })).sort((a, b) => b.score - a.score);
}
function idUpdate() {
  if (!idf || !$('#idForm')) return;
  // photos
  const dev = idf.photos.find(p => p.role === 'device'), bar = idf.photos.find(p => p.role === 'barcode');
  const pic = p => p ? (p.thumb ? `<img src="${safeImg(p.thumb)}" alt="">` : '<span class="ph-wait"></span>') : '';
  const barDone = bar && bar.done, barFound = bar && bar.barcode;
  $('#idSteps').innerHTML = `<div class="stepper"><span class="${dev ? 'ok' : 'on'}">1 Device</span><span class="${barFound ? 'ok' : dev ? 'on' : ''}">2 Barcode</span><span class="${barFound ? 'on' : ''}">3 Details</span></div>
  <div class="stepcard okc">${pic(dev)}<div><b>Device photo</b><span>${dev && !dev.done ? 'Recognizing…' : 'Used to recognize the item'}</span></div><button type="button" class="btn small" data-cam="device">Retake</button></div>
  ${bar ? `<div class="stepcard ${barFound ? 'okc' : barDone ? 'bad' : ''}">${pic(bar)}<div><b>Barcode photo</b><span>${!barDone ? 'Reading barcode and serial…' : barFound ? 'Read ' + esc(bar.barcode.text) : "No barcode found. Get closer, fill the photo with the barcode, and retake."}</span></div><button type="button" class="btn small${barDone && !barFound ? ' pri' : ''}" data-cam="barcode">Retake</button></div>`
    : `<div class="stepcard next"><div><b>Now take a photo of the barcode</b><span>Close up, with the serial number underneath in the shot.</span></div></div>
       <div class="big" style="margin-top:8px"><button type="button" class="btn pri" data-cam="barcode">${CAMERA_SVG}Take barcode photo</button><label class="btn">Choose photo<input type="file" data-role="barcode" accept="image/*" hidden></label></div>
       <p style="text-align:center;margin:6px 0 0"><button type="button" class="btn small" id="idNoBar">No barcode on this item</button></p>`}`;
  bindIdInputs();
  const nb = $('#idNoBar'); if (nb) nb.onclick = () => { idf.noBarcode = true; nb.closest('p').hidden = true; $('#idStep').textContent = 'A tag will be created for it. You can print a QR label later.'; };
  // barcode: prefer the barcode photo
  const withBc = (bar && bar.barcode) ? bar : idf.photos.find(p => p.barcode);
  if (withBc) setIdField('tag', withBc.barcode.text, 'barcode');
  // serial: the reading with the most agreement across photos
  const ser = idf.photos.filter(p => p.role === 'barcode').map(p => p.serial).filter(s => s && s.text).sort((a, b) => b.votes - a.votes)[0];
  if (ser) setIdField('serial', ser.text, 'photo');
  const crop = idf.photos.filter(p => p.role === 'barcode').map(p => p.serial).find(s => s && s.crop);
  $('#idCrop').innerHTML = crop ? `<div class="crop"><img src="${safeImg(crop.crop)}" alt="Area under the barcode"><span>Area the serial was read from. Compare it with the box above.</span></div>` : '';
  // item type
  const g = idGuess(); const box = $('#idGuess');
  const busy = idf.photos.some(p => !p.done);
  if (g.length) {
    const top = g[0]; const sure = top.sim >= 0.7 ? 'Very likely' : top.sim >= 0.55 ? 'Probably' : 'Not sure, maybe';
    box.innerHTML = `<div class="guess${top.sim < 0.55 ? ' low' : ''}"><span>${sure}</span><b>${esc(top.name)}</b>${g[1] ? `<small>Next closest: ${esc(g[1].name)}</small>` : ''}</div>`;
    if (!idf.dirty.has('type') && top.sim >= 0.55 && idf.autoType !== top.id) { idf.autoType = top.id; $('#idType').value = top.id; applyType(top.id); $('#h_type').textContent = 'recognized'; }
  } else if (idf.photos.some(p => p.role === 'device' && p.embedding) && !types.size) {
    box.innerHTML = `<div class="guess low"><span>The app hasn't been taught any item types yet.</span><b>Choose “+ New item type” below</b><small>These photos will teach it, so next time it recognizes this kind of item.</small></div>`;
  } else if (idf.photos.some(p => p.typeError)) {
    box.innerHTML = `<div class="guess low"><span>Recognition isn't available right now</span><small>${esc(idf.photos.find(p => p.typeError).typeError)}</small></div>`;
  } else box.innerHTML = '';
  if (!busy && !idf.noBarcode) $('#idStep').textContent = '';
  idTeachLabel();
}
async function addIdPhoto(file, role) {
  const mine = idf; if (!mine) return;
  // a retake replaces the earlier photo for that step
  mine.photos = mine.photos.filter(p => p.role !== role);
  if (role === 'device') mine.autoType = '';
  if (role === 'barcode') { mine.src.serial === 'photo' && !mine.dirty.has('serial') && $('#id_serial') && ($('#id_serial').value = ''); }
  const ph = { role, thumb: '', barcode: null, serial: null, embedding: '', done: false }; mine.photos.push(ph);
  if (!$('#idForm')) renderIdentify(); else idUpdate();
  if (role === 'barcode') { const el = $('#idSteps'); el && el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  try {
    await Vision.readPhoto(file, {
      wantType: role === 'device', wantText: role === 'barcode',
      onStep: t => { if (idf === mine && $('#idStep')) $('#idStep').textContent = t; },
      onPart: (k, v) => { ph[k] = v; if (idf === mine) idUpdate(); },
    });
  } catch (e) { toast(e.message || "Couldn't read that photo"); }
  ph.done = true; if (idf === mine) idUpdate();
}
async function saveIdentify() {
  const form = $('#idForm'); const d = Object.fromEntries(new FormData(form)); for (const k in d) d[k] = String(d[k]).trim();
  if (!d.name) { $('#id_name').focus(); return; }
  d.team = normTeam(d.team); d.serial = d.serial.toUpperCase();
  const items = []; let typeId = idf.typeId;
  if (typeId === '__new') {
    const nm = $('#idNewType').value.trim() || d.name;
    const ex = typeList().find(t => t.name.toLowerCase() === nm.toLowerCase());
    if (ex) typeId = ex.id; else { typeId = 't-' + Store.newId(); items.push({ collection: 'types', id: typeId, doc: { name: nm, category: d.category, examples: [] } }); }
  }
  if (typeId && $('#idTeach').checked) {
    const pending = items.find(i => i.id === typeId); const base = pending ? pending.doc : { ...types.get(typeId) };
    const add = idf.photos.filter(p => p.role === 'device' && p.embedding).map(p => ({ e: p.embedding, t: p.thumb, at: Date.now() }));
    const doc = { ...base, examples: [...(base.examples || []), ...add].slice(-40) };
    if (pending) pending.doc = doc; else items.push({ collection: 'types', id: typeId, doc });
  }
  const tag = d.tag || nextTag(); const exId = idf.existing && assets.has(idf.existing) ? idf.existing : null;
  const dup = !exId && [...assets.values()].find(a => String(a.tag).toLowerCase() === tag.toLowerCase());
  if (dup) { toast(`Tag ${tag} is already used`); return; }
  const id = exId || newId(tag);
  const base = exId ? assets.get(exId) : { status: 'in', holder: '', due: '', createdAt: Date.now() };
  const doc = withHist({ ...base, ...d, tag, typeId: typeId || base.typeId || '' }, { act: exId ? 'edit' : 'add', who: staff });
  items.push({ collection: 'assets', id, doc });
  try { await Store.putMany(items); } catch (e) { toast('This device is out of storage space. Download a backup and remove old items.'); return; }
  const prev = exId ? assets.get(exId) : null;
  idf = null;
  toast(exId ? 'Updated ' + doc.name : 'Added ' + doc.name, prev ? () => save(id, prev) : () => del('assets', id));
  if (scanMode) actionSheet(id); else showAsset(id);
}

/* ---------- in-app photo camera ---------- */
let camState = null; // { role, chain, busy }
const CAM_TEXT = {
  device: ['Device photo', 'Fit the whole item in the frame, then tap the button.'],
  barcode: ['Barcode photo', 'Fill the box with the barcode, serial underneath. It snaps by itself when it reads the code.'],
};
function setCamRole(role) {
  camState.role = role;
  const el = $('#camera'); el.classList.toggle('device', role === 'device');
  $('#cTitle').textContent = CAM_TEXT[role][0]; $('#cMsg').textContent = CAM_TEXT[role][1];
  $('#cSkip').hidden = role !== 'barcode';
  $('#cShoot').disabled = false;
  if (role === 'barcode') { Scanner.setCallback(() => shootCamera(true)); Scanner.resume(); } else Scanner.pause();
}
async function openCamera(role, chain) {
  if (!idf) return;
  camState = { role, chain: !!chain, busy: false };
  document.body.style.overflow = 'hidden';
  $('#camera').hidden = false; $('#cErr').hidden = true; $('#cShoot').hidden = false;
  setCamRole(role); $('#cMsg').textContent = 'Starting camera…';
  try {
    if (scanMode) Scanner.pause();
    await Scanner.start($('#cvideo'), null);
    $('#cTorch').hidden = !Scanner.hasTorch();
    setCamRole(camState.role);
  } catch (e) {
    let msg = e.message || 'The camera could not start.';
    if (e.name === 'NotAllowedError') msg = 'Camera access was blocked. Allow the camera for this site in your browser settings.';
    $('#cErr').innerHTML = `<b>Camera unavailable</b><p>${esc(msg)}</p><p>Use Library to pick a photo instead, or use your phone's camera:</p><label class="btn pri">${CAMERA_SVG}Phone camera<input type="file" id="cNative" accept="image/*" capture="environment" hidden></label>`;
    $('#cErr').hidden = false; $('#cShoot').hidden = true; $('#cMsg').textContent = '';
    $('#cNative').onchange = e2 => { const f = e2.target.files[0]; e2.target.value = ''; if (f) camGot(f); };
  }
}
function closeCamera() {
  if (!camState) return;
  camState = null; $('#camera').hidden = true; $('#cTorch').classList.remove('on');
  if (scanMode) { Scanner.start($('#video'), onScanned).then(() => Scanner.pause()).catch(() => {}); }
  else Scanner.stop();
}
function camGot(blob) {
  if (!camState) return;
  const role = camState.role;
  addIdPhoto(blob, role);
  if (role === 'device' && camState.chain) setCamRole('barcode');
  else closeCamera();
}
async function shootCamera(auto) {
  if (!camState || camState.busy) return;
  const c = Scanner.capture(); if (!c) return;
  camState.busy = true; Scanner.pause(); $('#cShoot').disabled = true;
  const fl = $('#cflash'); fl.classList.add('on'); setTimeout(() => fl.classList.remove('on'), 60);
  beep(auto ? 1100 : 900);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  camState.busy = false; camGot(blob);
}
$('#cShoot').onclick = () => shootCamera(false);
$('#cClose').onclick = closeCamera;
$('#cSkip').onclick = () => { if (idf) { idf.noBarcode = true; } closeCamera(); if ($('#idStep')) $('#idStep').textContent = 'No barcode photo. A tag will be created for it; you can print a QR label later.'; };
$('#cTorch').onclick = async () => { const on = !$('#cTorch').classList.contains('on'); if (await Scanner.setTorch(on)) $('#cTorch').classList.toggle('on', on); };
$('#cLib').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) camGot(f); };

/* ---------- teach item types ---------- */
function renderTeach() {
  const list = typeList();
  const used = Store.bytesUsed(), pct = Math.round(used / (5 * 1024 * 1024) * 100);
  return `<p style="max-width:760px;margin:0 0 14px;color:var(--mute)">Give each kind of equipment 8–15 photos: front and back, different angles, tables and lighting. The more variety, the better the guesses. Each photo is turned into a list of numbers on this device; only a small thumbnail is kept.</p>
  <form id="newType" class="card"><h2>Add an item type</h2><div class="two" style="margin:10px 0"><input name="name" placeholder="e.g. VEX V5 Controller" required aria-label="Item type name"><input name="category" list="dlCat" placeholder="Category, e.g. Electronics" aria-label="Category"></div><button class="btn pri">Add type</button></form>
  ${list.map(t => { const n = t.examples.length; return `<div class="card"><h2>${esc(t.name)}</h2><p>${esc(t.category || 'No category')} · ${n} photo${n === 1 ? '' : 's'}${n < 8 ? ` · add ${8 - n} more for good results` : ''}</p>
   ${n ? `<div class="thumbs">${t.examples.slice(-16).map(x => `<img src="${safeImg(x.t)}" alt="">`).join('')}</div>` : ''}
   <div class="acts"><label class="btn pri">${CAMERA_SVG}Take photo<input type="file" accept="image/*" capture="environment" data-teach="${esc(t.id)}" hidden></label><label class="btn">Choose photos<input type="file" accept="image/*" multiple data-teach="${esc(t.id)}" hidden></label>${n ? `<button class="btn" data-tundo="${esc(t.id)}">Remove last photo</button>` : ''}<button class="btn danger" data-tdel="${esc(t.id)}">Delete type</button></div></div>`; }).join('')}
  ${list.length ? `<div class="card"><h2>Test it</h2><p>Take a photo of any item to see what the app thinks it is. Nothing is saved.</p><label class="btn blue">${CAMERA_SVG}Test with a photo<input type="file" accept="image/*" capture="environment" id="tTest" hidden></label><div id="tRes"></div></div>` : ''}
  <p class="note">Storage used on this device: about ${pct}% of what the browser allows.</p>`;
}
let teaching = false;
async function teachPhotos(typeId, files) {
  if (teaching) return toast('Still learning the last photos…');
  teaching = true; let added = 0;
  try {
    for (let i = 0; i < files.length; i++) {
      toast(`Learning photo ${i + 1} of ${files.length}…`);
      const canvas = await Vision.fileToImage(files[i]);
      const e = await Vision.embed(canvas, t => toast(t));
      const t = types.get(typeId); if (!t) break;
      await Store.put('types', typeId, { ...t, examples: [...(t.examples || []), { e, t: Vision.thumbOf(canvas), at: Date.now() }].slice(-40) });
      added++;
    }
    toast(`Learned ${added} photo${added === 1 ? '' : 's'}`);
  } catch (err) { toast(err.message === 'Storage is full' ? 'This device is out of storage space.' : (err.message || "Couldn't learn that photo")); }
  teaching = false;
}
async function testPhoto(file) {
  const box = $('#tRes'); if (!box) return;
  box.innerHTML = '<div class="spin"></div>';
  try {
    const canvas = await Vision.fileToImage(file);
    const e = await Vision.embed(canvas, t => { box.innerHTML = `<p class="note">${esc(t)}</p>`; });
    const r = Vision.classify(e, typeList()).slice(0, 3);
    box.innerHTML = `<div class="testres"><img src="${safeImg(Vision.thumbOf(canvas))}" alt=""><ol>${r.map(x => `<li><b>${esc(x.name)}</b> <span>${Math.round(x.score * 100)}% of the vote · match ${x.sim.toFixed(2)}</span></li>`).join('')}</ol></div><p class="note">A match of 0.70 or more is a confident guess. Below 0.55 the app says it isn't sure.</p>`;
  } catch (err) { box.innerHTML = `<p class="note">${esc(err.message || "Couldn't test that photo")}</p>`; }
}

/* ---------- navigation & events ---------- */
function go(v) {
  if (v === 'add') return startIdentify({});
  if (v === 'sample') return loadSamples();
  if (v === 'clear') { q = ''; cat = ''; loc = ''; filter = 'all'; $('#q').value = ''; return render(); }
  view = v; if (v !== 'assets') filter = 'all';
  history.replaceState(null, '', v === 'assets' ? location.pathname : '#' + v);
  render(); scrollTo({ top: 0 });
}
function confirmSheet(title, msg, okLbl, fn) {
  openSheet(`${head(title)}<p>${msg}</p><div class="fa"><button class="btn" data-close>Cancel</button><button class="btn red" id="ok">${okLbl}</button></div>`, true);
  $('#ok').onclick = async () => { closeSheet(); await fn(); };
}

document.addEventListener('click', e => { if (e.target.closest('[data-scan]')) { e.preventDefault(); openScanner(); } });
$('#nav').onclick = e => { const b = e.target.closest('[data-v]'); if (b) go(b.dataset.v); };
$('#addB').onclick = () => startIdentify({});
$('#stats').onclick = e => { const b = e.target.closest('.stat'); if (!b) return; filter = filter === b.dataset.f ? 'all' : b.dataset.f; view = 'assets'; render(); };
$('#q').oninput = e => { q = e.target.value.trim(); if (view === 'setup') view = 'assets'; render(); };
$('#q').onkeydown = e => { // USB / Bluetooth scanners type the code and press Enter
  if (e.key !== 'Enter') return; const v = e.target.value.trim(); if (!v) return;
  const id = findCode(v); if (id) { e.target.value = ''; q = ''; render(); e.target.blur(); beep(); actionSheet(id); }
};
$('#cat').onchange = e => { cat = e.target.value; render(); };
$('#loc').onchange = e => { loc = e.target.value; render(); };

async function doX(x) {
  if (x === 'csvGo') preview($('#csvT').value);
  if (x === 'impGo') runImport();
  if (x === 'expC') download('rr-items-' + today() + '.csv', itemsCSV());
  if (x === 'expLog') download('rr-checkout-log-' + today() + '.csv', logCSV());
  if (x === 'labels') printLabels();
  if (x === 'backup') { download('rr-inventory-backup-' + today() + '.json', Store.exportAll(), 'application/json'); ls.set('rr_last_backup', String(Date.now())); }
  if (x === 'clrS') confirmSheet('Remove sample items?', 'All items marked “sample” and their log entries will be deleted.', 'Remove', async () => {
    for (const [id, l] of [...loans]) if (l.sample) await Store.remove('loans', id);
    for (const [id, a] of [...assets]) if (a.sample) await Store.remove('assets', id);
    toast('Sample items removed');
  });
  if (x === 'wipe') confirmSheet('Erase everything?', 'Every item and the whole check-out log on this device will be deleted. This cannot be undone.', 'Erase all', async () => { await Store.clearAll(); toast('All data erased'); });
  if (x === 'scanNext') { $('#sheet').hidden = true; openId = null; formOpen = false; if (scanMode) resumeScan(); else openScanner(); }
  if (x === 'doneClose') { closeSheet(); if (scanMode) closeScanner(); }
  if (x === 'typeTag') typeTagSheet();
}
$('#view').addEventListener('click', e => {
  const r = e.target.closest('[data-id]'); if (r) return showAsset(r.dataset.id);
  const g = e.target.closest('[data-go]'); if (g) return go(g.dataset.go);
  const lf = e.target.closest('[data-lf]'); if (lf) { logF = lf.dataset.lf; return render(); }
  const td = e.target.closest('[data-tdel]'); if (td) { const t = types.get(td.dataset.tdel); return confirmSheet('Delete item type?', `“${esc(t.name)}” and its ${(t.examples || []).length} taught photos will be removed. Items keep their names.`, 'Delete', () => Store.remove('types', td.dataset.tdel)); }
  const tu = e.target.closest('[data-tundo]'); if (tu) { const t = types.get(tu.dataset.tundo); return Store.put('types', tu.dataset.tundo, { ...t, examples: (t.examples || []).slice(0, -1) }); }
  const x = e.target.closest('[data-x]'); if (x) doX(x.dataset.x);
});
$('#view').addEventListener('submit', async e => {
  if (e.target.id === 'newType') {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); const name = String(d.name || '').trim(); if (!name) return;
    if (typeList().some(t => t.name.toLowerCase() === name.toLowerCase())) return toast('That item type already exists');
    await Store.put('types', 't-' + Store.newId(), { name, category: String(d.category || '').trim(), examples: [] }); toast('Added ' + name + '. Now add photos.'); return;
  }
  if (e.target.id === 'stf') { e.preventDefault(); setStaff($('#stIn').value); $('#stIn').blur(); toast('Name saved on this device'); } });
$('#view').addEventListener('change', e => {
  if (e.target.dataset && e.target.dataset.teach) { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) teachPhotos(e.target.dataset.teach, fs); return; }
  if (e.target.id === 'tTest') { const fl = e.target.files[0]; e.target.value = ''; if (fl) testPhoto(fl); return; }
  const f = e.target.files && e.target.files[0]; if (!f) return;
  const r = new FileReader();
  if (e.target.id === 'csvF') { r.onload = () => preview(String(r.result)); r.readAsText(f); }
  if (e.target.id === 'restoreF') {
    r.onload = () => {
      const txt = String(r.result);
      openSheet(`${head('Restore backup')}<p>How should <b>${esc(f.name)}</b> be restored?</p><div class="fa" style="flex-direction:column"><button class="btn pri" id="rMerge">Merge with what's here</button><button class="btn red" id="rRep">Replace everything on this device</button><button class="btn" data-close>Cancel</button></div>`, true);
      const run = async mode => { try { const n = await Store.importAll(txt, mode); closeSheet(); toast(`Restored ${n.assets} items and ${n.loans} log entries`); } catch (err) { closeSheet(); toast(err.message || "Couldn't restore that file"); } };
      $('#rMerge').onclick = () => run('merge'); $('#rRep').onclick = () => run('replace');
    };
    r.readAsText(f);
  }
  e.target.value = '';
});
$('#sheet').addEventListener('click', e => {
  const cm = e.target.closest('[data-cam]'); if (cm) return openCamera(cm.dataset.cam, cm.dataset.chain === '1');
  if (e.target.id === 'sheet' || e.target.closest('[data-close]')) return closeSheet();
  const x = e.target.closest('[data-x]'); if (x) return doX(x.dataset.x);
  const b = e.target.closest('[data-a]'); if (b) return act(b.dataset.a, openId);
  const r = e.target.closest('a[data-id]'); if (r) showAsset(r.dataset.id);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (camState) closeCamera(); else if (!$('#sheet').hidden) closeSheet(); else if (scanMode) closeScanner(); }
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (camState) closeCamera(); if (scanMode) closeScanner(); } });

function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (VIEWS.includes(h)) { view = h; render(); }
  else if (h && assets.has(h)) actionSheet(h);
}
addEventListener('hashchange', route);

/* ---------- start ---------- */
let first = true;
Store.subscribe(d => {
  assets = new Map(Object.entries(d.assets));
  types = new Map(Object.entries(d.types || {}));
  if (idf && $('#idType')) fillTypeSelect();
  loans = new Map(Object.entries(d.loans));
  render();
  if (openId && !formOpen) { assets.has(openId) ? showAsset(openId) : closeSheet(); }
  if (first) { first = false; route(); }
});
setTimeout(() => Scanner.preload(), 2000);
})();
