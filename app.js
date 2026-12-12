'use strict';
/* ---------- Config ---------- */
const CLIENT_ID = '181661616063-ccorepmv131hpoa7t99o27f80fr9gqk7.apps.googleusercontent.com';
/* Full Sheets scope (not drive.file) so this respects normal Google Sheets sharing: anyone
   the spreadsheet owner shared it with (as editor) can open it here just by pasting its
   link, exactly like the Calendar scope already works with normal Calendar sharing. */
const SCOPES = ['https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/spreadsheets'];
const DAY_START = 6, DAY_END = 23, HOUR_PX = 48, SNAP = 15;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const CAL = 'https://www.googleapis.com/calendar/v3';
const SH = 'https://sheets.googleapis.com/v4/spreadsheets';
const OWNERS = { martin: 'Martin', betka: 'Bětka', both: 'Společně' };
const FREQ = { weekly: 'týdně', biweekly: 'jednou za 14 dní', monthly: 'měsíčně' };
const DURS = [15, 30, 45, 60, 90, 120];
const WD = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'];
const TABS = {
  chores: ['id', 'name', 'freq', 'lastOwner', 'lastDuration', 'lastDone', 'skipFrom', 'active'],
  // sessionId is reserved for stacked sessions (several chores in one event), switched on later
  assignments: ['id', 'choreId', 'owner', 'start', 'duration', 'calendarId', 'eventId', 'status', 'sessionId', 'created'],
  log: ['date', 'choreId', 'choreName', 'owner', 'assignmentId'],
  groceries: ['id', 'name', 'status', 'added', 'bought'],
  config: ['key', 'value'],
  todo: ['id', 'name', 'done', 'owner', 'created'],
  recipes: ['id', 'name', 'notes'],
  recipeIngredients: ['id', 'recipeId', 'name', 'qty']
};
const SEED = {
  weekly: ['vyluxovat gauč', 'vysát za postelí', 'vyčistit lilce záchod', 'vynést tříděný odpad', 'umýt koupelnu',
    'umýt záchod a VŽDY otřít podlahu kolem něj', 'zalít kytky', 'vymyslet, co budeme vařit', 'objednat nákup',
    'vyprat ručníky a koupelnovou předložku', 'vytřídit si sluhu a věci hodit do prádla nebo pověsit do skříně',
    'vyprat tmavé', 'vyprat barevné', 'vibe check', 'Martinův stůl oluxovat/oprášit a otřít',
    'komoda v obýváku - otřít od chlupů a vyleštit', 'složit prádlo', 'utřít jídelní a konferenční stůl'],
  biweekly: ['otřít zrcadla', 'převlíct postel', 'otřít kuchyňskou linku (dvířka)', 'vyměnit lilce záchod',
    'vyprat deky od gauče', 'vyprat bílé', 'umýt sporák'],
  monthly: ['Antiparazitikum roza', 'břetislavova velká fuška', 'objednat granule lilce', 'objednat granule roze',
    'randíčko', 'objednat kočkolit', 'vyprat polštáře od gauče', 'Róza odčervit', 'Lilka odčervit']
};

/* ---------- State ---------- */
const S = {
  token: null, tokenExp: 0, booted: false,
  sheetId: store('get', 'hp_sheet'),
  chores: [], assignments: [], log: [], groceries: [], config: {},
  todo: [], recipes: [], recipeIngredients: [],
  calendars: [], events: [],
  view: 'week', anchor: null, drag: null, logRemoved: new Set(), mobTab: 'plan'
};

/* ---------- Helpers ---------- */
function store(op, k, v) {
  try {
    if (op === 'get') return localStorage.getItem(k);
    if (op === 'set') localStorage.setItem(k, v);
    if (op === 'del') localStorage.removeItem(k);
  } catch (e) { /* storage unavailable */ }
  return null;
}
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function parseYmd(s) {
  if (s === '' || s == null) return null;
  if (typeof s === 'number') { const b = new Date(1899, 11, 30); b.setDate(b.getDate() + Math.floor(s)); return b; }
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return y ? new Date(y, m - 1, d) : null;
}
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const mondayOf = d => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const sameDay = (a, b) => ymd(a) === ymd(b);
const fmtTime = d => `${d.getHours()}:${pad(d.getMinutes())}`;
const fmtDay = d => `${d.getDate()}. ${d.getMonth() + 1}.`;
const fmtDayLong = d => `${WD[(d.getDay() + 6) % 7]} ${fmtDay(d)}`;
const choreById = id => S.chores.find(c => c.id === id);
const calKey = calId => ['martin', 'betka', 'both'].find(k => S.config['cal_' + k] === calId) || null;
const calIds = () => [...new Set(['martin', 'betka', 'both'].map(k => S.config['cal_' + k]).filter(Boolean))];
const plannedFor = choreId => S.assignments.find(a => a.choreId === choreId && a.status === 'planned');
const assignEnd = a => new Date(a.start).getTime() + a.duration * 60000;
/* Stacked blocks: several chores sharing one calendar event. A chore on its own
   is simply a session of one (sessionId empty → its own id is the key), so none
   of the existing solo code paths need to know sessions exist at all. */
const sessionKey = a => a.sessionId || a.id;
const sessionMembers = key => S.assignments.filter(x => (x.status === 'planned' || x.status === 'done') && sessionKey(x) === key);

function toast(msg, type = '', action) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.fn(); el.remove(); };
    el.appendChild(b);
  }
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), action ? 7000 : 4000);
}
function syncState(text, err) { const s = $('#sync-state'); s.textContent = text; s.classList.toggle('err', !!err); }

/* ---------- Auth ---------- */
let tokenClient = null, expiryTimer = null;
class AuthError extends Error {}

function initAuth() {
  const t = setInterval(() => {
    if (!window.google?.accounts?.oauth2) return;
    clearInterval(t);
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES.join(' '),
      callback: onToken,
      error_callback: e => { if (e?.type !== 'popup_closed') toast('Přihlášení se nepovedlo. Zkus to znovu.', 'err'); }
    });
    $('#signin-btn').disabled = false;
  }, 100);
}
function signIn() { if (tokenClient) tokenClient.requestAccessToken({ prompt: '' }); }

function onToken(resp) {
  if (resp.error) { toast('Přihlášení se nepovedlo. Zkus to znovu.', 'err'); return; }
  if (!google.accounts.oauth2.hasGrantedAllScopes(resp, ...SCOPES)) {
    toast('Chybí oprávnění. Při přihlášení zaškrtni Kalendář i soubory na Disku.', 'err');
    return;
  }
  setToken(resp.access_token, Date.now() + (Number(resp.expires_in) - 60) * 1000);
  $('#reauth').hidden = true;
  if (S.booted) refreshAll(); else boot();
}
function setToken(t, exp) {
  S.token = t; S.tokenExp = exp;
  try { sessionStorage.setItem('hp_token', JSON.stringify({ t, exp })); } catch (e) {}
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => { S.token = null; if (S.booted) $('#reauth').hidden = false; }, Math.max(0, exp - Date.now()));
}
function restoreToken() {
  try {
    const v = JSON.parse(sessionStorage.getItem('hp_token') || 'null');
    if (v && v.exp > Date.now() + 30000) { setToken(v.t, v.exp); return true; }
  } catch (e) {}
  return false;
}
function signOut() {
  if (S.token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(S.token, () => {});
  try { sessionStorage.removeItem('hp_token'); } catch (e) {}
  location.reload();
}

/* ---------- API ---------- */
async function api(url, opts = {}) {
  if (!S.token || Date.now() > S.tokenExp) { $('#reauth').hidden = !S.booted; throw new AuthError('auth'); }
  const res = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (res.status === 401) { S.token = null; if (S.booted) $('#reauth').hidden = false; throw new AuthError('auth'); }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) { const err = new Error(data?.error?.message || ('HTTP ' + res.status)); err.status = res.status; throw err; }
  return data;
}
function handleErr(e, what) {
  if (e instanceof AuthError) { if (!S.booted) showSignin(); return; }
  console.error(e);
  toast(`${what}: ${e.message}`, 'err');
  syncState('Chyba', true);
}

/* ---------- Sheet storage ---------- */
async function createSheet() {
  const body = { properties: { title: 'Domácnost – data plánovače' }, sheets: Object.keys(TABS).map(title => ({ properties: { title } })) };
  const r = await api(SH, { method: 'POST', body: JSON.stringify(body) });
  return r.spreadsheetId;
}
function seedChores() {
  let n = 0;
  return Object.entries(SEED).flatMap(([freq, names]) => names.map(name => ({
    id: 'c' + pad(++n), name, freq, lastOwner: '', lastDuration: '', lastDone: '', skipFrom: '', active: true
  })));
}
async function loadSheet() {
  const tabs = Object.keys(TABS);
  const q = tabs.map(t => 'ranges=' + enc(`${t}!A1:Z`)).join('&');
  const r = await api(`${SH}/${S.sheetId}/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE`);
  const rows = {};
  r.valueRanges.forEach((vr, i) => {
    const vals = vr.values || [];
    const head = vals[0] || TABS[tabs[i]];
    rows[tabs[i]] = vals.slice(1).filter(row => row.some(c => c !== '')).map(row => Object.fromEntries(head.map((k, j) => [k, row[j] ?? ''])));
  });
  S.chores = rows.chores.map(c => ({ ...c, id: String(c.id), name: String(c.name), lastDuration: Number(c.lastDuration) || '',
    active: !(c.active === false || String(c.active).toLowerCase() === 'false' || c.active === 0 || String(c.active).toLowerCase() === 'ne') }));
  S.assignments = rows.assignments.map(a => ({ ...a, id: String(a.id), choreId: String(a.choreId), duration: Number(a.duration) || 30 }));
  S.log = rows.log;
  S.groceries = (rows.groceries || []).map(g => ({ ...g, id: String(g.id || uid()), name: String(g.name).trim(), status: g.status || 'open' }));
  S.config = Object.fromEntries(rows.config.map(r => [r.key, String(r.value)]));
  S.todo = (rows.todo || []).map(t => ({ ...t, id: String(t.id || uid()), name: String(t.name).trim(), done: t.done === true || String(t.done).toLowerCase() === 'true' }));
  S.recipes = (rows.recipes || []).map(r => ({ ...r, id: String(r.id || uid()), name: String(r.name).trim() }));
  S.recipeIngredients = (rows.recipeIngredients || []).map(i => ({ ...i, id: String(i.id || uid()), recipeId: String(i.recipeId), name: String(i.name).trim() }));
}
const tabRows = t => t === 'config' ? Object.entries(S.config).map(([key, value]) => ({ key, value })) : S[t];

let saveChain = Promise.resolve();
function save() {
  syncState('Ukládám…');
  saveChain = saveChain.then(doSave).then(() => syncState('Uloženo')).catch(e => handleErr(e, 'Uložení do tabulky selhalo'));
  return saveChain;
}
async function ensureTabs() {
  const r = await api(`${SH}/${S.sheetId}?fields=sheets.properties.title`);
  const have = (r.sheets || []).map(x => x.properties.title);
  const missing = Object.keys(TABS).filter(t => !have.includes(t));
  if (missing.length) await api(`${SH}/${S.sheetId}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: missing.map(title => ({ addSheet: { properties: { title } } })) }) });
}
/* Keep grocery rows added elsewhere (Bětka's phone, Claude) since the last load */
async function mergeRemoteGroceries() {
  const r = await api(`${SH}/${S.sheetId}/values/${enc('groceries!A1:Z')}?valueRenderOption=UNFORMATTED_VALUE`);
  const vals = r.values || [], head = vals[0] || TABS.groceries;
  const local = new Set(S.groceries.map(g => g.id));
  for (const row of vals.slice(1)) {
    const g = Object.fromEntries(head.map((k, j) => [k, row[j] ?? '']));
    if (!String(g.name).trim()) continue;
    if (!g.id) g.id = uid();
    if (!local.has(String(g.id))) S.groceries.push({ ...g, id: String(g.id), name: String(g.name).trim(), status: g.status || 'open' });
  }
}
/* Same idea as groceries: todo items added on the other phone since the last load */
async function mergeRemoteTodo() {
  const r = await api(`${SH}/${S.sheetId}/values/${enc('todo!A1:Z')}?valueRenderOption=UNFORMATTED_VALUE`);
  const vals = r.values || [], head = vals[0] || TABS.todo;
  const local = new Set(S.todo.map(t => t.id));
  for (const row of vals.slice(1)) {
    const t = Object.fromEntries(head.map((k, j) => [k, row[j] ?? '']));
    if (!String(t.name).trim()) continue;
    if (!t.id) t.id = uid();
    if (!local.has(String(t.id))) S.todo.push({ ...t, id: String(t.id), name: String(t.name).trim(), done: t.done === true || String(t.done).toLowerCase() === 'true' });
  }
}
/* Two phones can write the same sheet. Before saving, take over rows changed elsewhere
   unless this device changed them itself (_t marks local edits). */
async function mergeRemote() {
  const tabs = ['chores', 'assignments', 'log'];
  const q = tabs.map(t => 'ranges=' + enc(`${t}!A1:Z`)).join('&');
  const r = await api(`${SH}/${S.sheetId}/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE`);
  const rem = {};
  r.valueRanges.forEach((vr, i) => {
    const vals = vr.values || [], head = vals[0] || TABS[tabs[i]];
    rem[tabs[i]] = vals.slice(1).filter(row => row.some(c => c !== '')).map(row => Object.fromEntries(head.map((k, j) => [k, row[j] ?? ''])));
  });
  for (const [tab, norm] of [['chores', c => ({ ...c, id: String(c.id) })], ['assignments', a => ({ ...a, id: String(a.id), choreId: String(a.choreId), duration: Number(a.duration) || 30 })]]) {
    const local = new Map(S[tab].map(x => [x.id, x]));
    for (const raw of rem[tab]) {
      const x = norm(raw), l = local.get(x.id);
      if (!l) { S[tab].push(x); continue; }
      if (!l._t) Object.assign(l, x, tab === 'chores' ? { active: !(x.active === false || String(x.active).toLowerCase() === 'false' || x.active === 0 || String(x.active).toLowerCase() === 'ne') } : {});
    }
  }
  const key = e => `${e.date}|${e.choreId}|${e.assignmentId}`;
  const have = new Set(S.log.map(key));
  for (const e of rem.log) if (!have.has(key(e)) && !S.logRemoved.has(key(e))) S.log.push(e);
}
async function doSave() {
  const tabs = Object.keys(TABS);
  const t0 = Date.now();
  await mergeRemoteGroceries();
  await mergeRemoteTodo();
  await mergeRemote();
  const data = tabs.map(t => ({ range: `${t}!A1`, values: [TABS[t], ...tabRows(t).map(o => TABS[t].map(k => o[k] ?? ''))] }));
  await api(`${SH}/${S.sheetId}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
  const ranges = tabs.map(t => `${t}!A${tabRows(t).length + 2}:Z`);
  await api(`${SH}/${S.sheetId}/values:batchClear`, { method: 'POST', body: JSON.stringify({ ranges }) });
  for (const x of [...S.chores, ...S.assignments]) if (x._t && x._t < t0) delete x._t;
}

/* ---------- Calendar ---------- */
async function loadCalendarList() {
  const r = await api(`${CAL}/users/me/calendarList?minAccessRole=writer&maxResults=250`);
  S.calendars = (r.items || []).sort((a, b) => (a.summaryOverride || a.summary).localeCompare(b.summaryOverride || b.summary, 'cs'));
}
function normEvent(ev, calId) {
  const allDay = !!ev.start?.date;
  const start = allDay ? parseYmd(ev.start.date).getTime() : new Date(ev.start.dateTime).getTime();
  const end = allDay ? parseYmd(ev.end.date).getTime() : new Date(ev.end.dateTime).getTime();
  return { id: ev.id, calId, title: ev.summary || 'Obsazeno', allDay, start, end,
    transparent: ev.transparency === 'transparent', assignId: ev.extendedProperties?.private?.hpAssignment || null,
    sessionId: ev.extendedProperties?.private?.hpSession || ev.extendedProperties?.private?.hpAssignment || null,
    reminder: !!ev.extendedProperties?.private?.hpReminder };
}
async function listEvents(calId, params) {
  let items = [], pageToken;
  do {
    const q = new URLSearchParams({ singleEvents: 'true', maxResults: '2500', ...params });
    if (pageToken) q.set('pageToken', pageToken);
    const r = await api(`${CAL}/calendars/${enc(calId)}/events?${q}`);
    items = items.concat((r.items || []).filter(e => e.status !== 'cancelled'));
    pageToken = r.nextPageToken;
  } while (pageToken);
  return items;
}
async function loadView() {
  const { start, end } = viewRange();
  const all = await Promise.all(calIds().map(async id =>
    (await listEvents(id, { timeMin: start.toISOString(), timeMax: end.toISOString(), orderBy: 'startTime' })).map(e => normEvent(e, id))));
  S.events = all.flat().filter(e => !e.reminder);
}
const evTitle = (ch, done) => `${done ? '✓ ' : ''}🧹 ${ch.name}`;
/* members: [{ch, a}, …] sharing one calendar event. One member behaves exactly
   like the old solo eventBody; several merge into one "Úklid: a, b, c" event. */
function eventBodyFor(members) {
  const allDone = members.every(m => m.a.status === 'done');
  const a0 = members[0].a, s = new Date(a0.start), e = new Date(assignEnd(a0));
  const names = members.map(m => m.ch.name);
  return {
    summary: members.length === 1 ? evTitle(members[0].ch, allDone) : `${allDone ? '✓ ' : ''}🧹 ${names.join(', ')}`,
    description: members.length === 1 ? 'Naplánováno v aplikaci Domácnost.' : `Naplánováno v aplikaci Domácnost: ${names.join(', ')}.`,
    start: { dateTime: s.toISOString(), timeZone: TZ },
    end: { dateTime: e.toISOString(), timeZone: TZ },
    extendedProperties: { private: { hpApp: '1', hpSession: sessionKey(a0), hpAssignment: a0.id, hpChores: members.map(m => m.ch.id).join(',') } }
  };
}
function upsertLocalEvent(ev, calId) {
  S.events = S.events.filter(e => e.id !== ev.id);
  S.events.push(normEvent(ev, calId));
}

/* Two-way sync: read app-tagged events and update our records */
async function syncFromCalendar() {
  const found = new Map();
  await Promise.all(calIds().map(async id => {
    for (const ev of await listEvents(id, { privateExtendedProperty: 'hpApp=1' })) {
      const sid = ev.extendedProperties?.private?.hpSession || ev.extendedProperties?.private?.hpAssignment;
      if (sid) found.set(sid, { ev, calId: id });
    }
  }));
  let changed = 0;
  for (const a of S.assignments) {
    if (a.status !== 'planned') continue;
    const f = found.get(sessionKey(a));
    if (!f) { a.status = 'deleted'; changed++; continue; }
    const st = f.ev.start?.dateTime, en = f.ev.end?.dateTime;
    if (!st || !en) continue;
    const s = new Date(st), dur = Math.round((new Date(en) - s) / 60000);
    if (+s !== +new Date(a.start) || dur !== a.duration || f.calId !== a.calendarId) {
      queueReminders(a.start, s);
      Object.assign(a, { start: s.toISOString(), duration: dur, calendarId: f.calId, owner: calKey(f.calId) || a.owner, eventId: f.ev.id });
      changed++;
    }
    // ticked straight in Google Calendar by putting ✓ in front of the title
    if (/^\s*✓/.test(f.ev.summary || '')) { completeAssignment(a, new Date(a.start)); queueReminders(a.start); changed++; }
  }
  if (changed) await save();
}
/* Done only when someone ticks it. Past unticked ones wait in "Udělali jste to?" */
const awaitingConfirm = () => S.assignments.filter(a => a.status === 'planned' && assignEnd(a) <= Date.now())
  .sort((a, b) => new Date(a.start) - new Date(b.start));
function completeAssignment(a, when) {
  a.status = 'done'; a._t = Date.now();
  const ch = choreById(a.choreId);
  if (ch && (!parseYmd(ch.lastDone) || parseYmd(ch.lastDone) < startOfDay(when))) { ch.lastDone = ymd(when); ch._t = Date.now(); }
  S.log.push({ date: ymd(when), choreId: a.choreId, choreName: ch?.name || '', owner: a.owner, assignmentId: a.id });
}

/* ---------- Due logic ---------- */
function choreDue(ch) {
  const done = parseYmd(ch.lastDone), skip = parseYmd(ch.skipFrom);
  // A skip only defers to the next week's planning session, whatever the chore's frequency —
  // it's "not this week", not "push the whole cycle out" (biweekly/monthly chores were
  // otherwise skipped for 14/~30 days instead of 7).
  if (skip && (!done || skip > done)) return { date: addDays(mondayOf(skip), 7), fresh: false };
  if (!done) return { date: mondayOf(new Date()), fresh: true };
  let d;
  if (ch.freq === 'biweekly') d = addDays(mondayOf(done), 14);
  else if (ch.freq === 'monthly') d = mondayOf(new Date(done.getFullYear(), done.getMonth() + 1, Math.min(done.getDate(), 28)));
  else d = addDays(mondayOf(done), 7);
  return { date: d, fresh: false };
}
function dueBuckets() {
  const today = startOfDay(new Date());
  const horizon = viewRange().end;
  const due = [], later = [];
  for (const ch of S.chores) {
    if (!ch.active || plannedFor(ch.id)) continue;
    const { date, fresh } = choreDue(ch);
    const item = { ch, date, fresh, overdue: !fresh && date <= today };
    (date < horizon ? due : later).push(item);
  }
  const fo = { weekly: 0, biweekly: 1, monthly: 2 };
  due.sort((a, b) => (b.overdue - a.overdue) || (a.date - b.date) || ((fo[a.ch.freq] ?? 3) - (fo[b.ch.freq] ?? 3)) || a.ch.name.localeCompare(b.ch.name, 'cs'));
  later.sort((a, b) => a.date - b.date);
  return { due, later };
}

/* ---------- View range ---------- */
function defaultAnchor() {
  const t = new Date(), wd = (t.getDay() + 6) % 7;
  return wd >= 5 ? addDays(mondayOf(t), 7) : mondayOf(t); // weekend → plan next week
}
function viewRange() {
  if (S.view === 'month') {
    const month = new Date(S.anchor.getFullYear(), S.anchor.getMonth(), 1);
    const start = mondayOf(month);
    return { start, end: addDays(start, 42), month };
  }
  return { start: S.anchor, end: addDays(S.anchor, 7) };
}

/* ---------- Rendering ---------- */
function render() {
  renderRangeLabel(); renderSide(); renderGroceries(); renderCal();
  if (S.mobTab === 'todo') renderTodo();
  if (S.mobTab === 'recipes') renderRecipes();
}

function renderRangeLabel() {
  const { start, end, month } = viewRange();
  $('#range-label').textContent = month
    ? month.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' })
    : `${fmtDay(start)} – ${fmtDay(addDays(end, -1))} ${addDays(end, -1).getFullYear()}`;
  document.querySelectorAll('#view-toggle button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === S.view)));
}

function tagHtml(item) {
  const { ch, date, overdue, fresh } = item;
  const last = parseYmd(ch.lastDone);
  const when = fresh ? 'zatím nikdy' : overdue ? `po termínu od ${fmtDay(date)}` : `od ${fmtDay(date)}`;
  const meta = [FREQ[ch.freq] || ch.freq, when, last ? `naposledy ${fmtDay(last)}` : ''].filter(Boolean).join(', ');
  return `<li class="tag ${ch.lastOwner ? 'o-' + esc(ch.lastOwner) : ''} ${overdue ? 'overdue' : ''}" draggable="true" data-chore="${esc(ch.id)}" tabindex="0">
    <span class="t-body"><span class="t-name">${esc(ch.name)}</span><span class="t-meta">${esc(meta)}</span></span>
    <span class="t-actions">
      <button type="button" class="pill" data-act="skip" title="Tento cyklus vynechat">↷ Vynechat</button>
      <button type="button" class="tick" data-act="done" title="Už je hotovo" aria-label="Už je hotovo: ${esc(ch.name)}"></button>
    </span></li>`;
}

function renderSide() {
  const { due, later } = dueBuckets();
  $('#due-count').textContent = due.length ? String(due.length) : '';
  const groups = [['weekly', 'Týdně'], ['biweekly', 'Jednou za 14 dní'], ['monthly', 'Měsíčně']];
  const byId = (a, b) => a.ch.id.localeCompare(b.ch.id, 'cs', { numeric: true });
  const known = groups.map(g => g[0]);
  const other = due.filter(i => !known.includes(i.ch.freq));
  $('#due-list').innerHTML = due.length ? groups.concat(other.length ? [['_other', 'Ostatní']] : []).map(([f, label]) => {
    const list = (f === '_other' ? other : due.filter(i => i.ch.freq === f)).sort(byId);
    return list.length ? `<li class="grp">${label} <small>${list.length}</small></li>` + list.map(tagHtml).join('') : '';
  }).join('') : '<li class="empty">Na tento týden je všechno naplánované.</li>';
  $('#later-list').innerHTML = later.length ? later.map(tagHtml).join('') : '<li class="empty">Nic dalšího.</li>';
  $('#due-hint').hidden = !due.length;

  const pend = awaitingConfirm();
  $('#confirm-panel').hidden = !pend.length;
  $('#confirm-panel').innerHTML = pend.length ? confirmHtml(pend) : '';

  const today = startOfDay(new Date()), tomorrow = addDays(today, 1), after = addDays(today, 2);
  const items = S.assignments
    .filter(a => (a.status === 'done' || (a.status === 'planned' && assignEnd(a) > Date.now())) && new Date(a.start) >= today && new Date(a.start) < after)
    .sort((a, b) => new Date(a.start) - new Date(b.start));
  const group = (label, from, to) => {
    const list = items.filter(a => new Date(a.start) >= from && new Date(a.start) < to);
    if (!list.length) return '';
    return `<h3>${label}</h3><ul class="today-list">${list.map(a => {
      const ch = choreById(a.choreId);
      return `<li class="${a.status === 'done' ? 'done' : ''}"><span class="tl-time">${fmtTime(new Date(a.start))}</span>
        <span class="owner-dot d-${esc(a.owner)}" title="${esc(OWNERS[a.owner] || '')}"></span>
        <span class="tl-name">${esc(ch?.name || '')}</span>
        ${a.status === 'planned' ? `<button class="tick full" data-assign-done="${esc(a.id)}" aria-label="Hotovo: ${esc(ch?.name || '')}" title="Hotovo"></button>` : '<span class="tick is-on" aria-label="Hotovo"></span>'}</li>`;
    }).join('')}</ul>`;
  };
  const html = group('Dnes', today, tomorrow) + group('Zítra', tomorrow, after);
  $('#today-panel').innerHTML = html;
  $('#today-panel').hidden = !html;
}

function confirmHtml(list) {
  return `<h3>Udělali jste to?</h3><p class="hint">Čas už proběhl a nikdo to neodškrtl.</p><ul class="confirm-list">${list.map(a => {
    const ch = choreById(a.choreId), st = new Date(a.start);
    return `<li><span class="owner-dot d-${esc(a.owner)}"></span><span class="c-body">${esc(ch?.name || '')}<small>${fmtDayLong(st)} v ${fmtTime(st)}, ${esc(OWNERS[a.owner] || '')}</small></span>
      <button class="tick full" data-assign-done="${esc(a.id)}" aria-label="Ano, hotovo: ${esc(ch?.name || '')}" title="Ano, hotovo"></button>
      <button class="xbtn" data-confirm-no="${esc(a.id)}" aria-label="Ne, vrátit do seznamu: ${esc(ch?.name || '')}" title="Ne, nestihlo se"></button></li>`;
  }).join('')}</ul>`;
}

/* ---------- Groceries ---------- */
const gkey = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
function grocHistory() {
  const m = new Map();
  for (const g of S.groceries) { const k = gkey(g.name); if (k && !m.has(k)) m.set(k, g.name); }
  return m;
}
function canonicalName(raw) {
  const k = gkey(raw), hist = grocHistory();
  if (hist.has(k)) return hist.get(k);
  if (k.length >= 3) {
    const hits = [...hist.entries()].filter(([hk]) => hk.startsWith(k));
    if (hits.length === 1) return hits[0][1];
  }
  const t = String(raw).trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function renderGroceries() {
  const today = ymd(new Date());
  const open = S.groceries.filter(g => g.status === 'open');
  const recent = S.groceries.filter(g => g.status === 'bought' && g.bought === today);
  $('#groc-count').textContent = open.length ? String(open.length) : '';
  $('#groc-list').innerHTML = open.concat(recent).map(g => `<li class="${g.status}">
      <label><input type="checkbox" data-groc="${esc(g.id)}" ${g.status === 'bought' ? 'checked' : ''}><span>${esc(g.name)}</span></label>
      <button class="x" data-groc-del="${esc(g.id)}" aria-label="Smazat ${esc(g.name)}">×</button></li>`).join('')
    || '<li class="empty">Nic nechybí.</li>';
  $('#groc-actions').hidden = !open.length;
  $('#groc-hist').innerHTML = [...grocHistory().values()].sort((a, b) => a.localeCompare(b, 'cs')).map(n => `<option value="${esc(n)}">`).join('');
}
$('#groc-form').onsubmit = e => {
  e.preventDefault();
  const raw = $('#groc-input').value;
  if (!raw.trim()) return;
  const name = canonicalName(raw);
  $('#groc-input').value = '';
  if (S.groceries.some(g => g.status === 'open' && gkey(g.name) === gkey(name))) { toast(`${name} už na seznamu je.`); return; }
  S.groceries.push({ id: uid(), name, status: 'open', added: ymd(new Date()), bought: '' });
  renderGroceries(); save();
};
$('#groc-list').addEventListener('change', e => {
  const g = S.groceries.find(x => x.id === e.target.dataset.groc);
  if (!g) return;
  g.status = e.target.checked ? 'bought' : 'open';
  g.bought = e.target.checked ? ymd(new Date()) : '';
  renderGroceries(); save();
});
$('#groc-list').addEventListener('click', e => {
  const id = e.target.closest('[data-groc-del]')?.dataset.grocDel;
  if (!id) return;
  const g = S.groceries.find(x => x.id === id);
  g.status = 'deleted';
  renderGroceries(); save();
});
$('#groc-copy').onclick = async () => {
  const text = S.groceries.filter(g => g.status === 'open').map(g => g.name).join('\n');
  try { await navigator.clipboard.writeText(text); toast('Seznam zkopírován. Vlož ho do asistenta na Rohlíku.'); }
  catch (e) { prompt('Zkopíruj seznam:', text.replace(/\n/g, ', ')); }
};
$('#groc-clear').onclick = () => {
  const today = ymd(new Date());
  S.groceries.filter(g => g.status === 'open').forEach(g => { g.status = 'bought'; g.bought = today; });
  renderGroceries(); save(); toast('Vše označeno jako nakoupené.');
};

/* ---------- Todo ---------- */
function renderTodo() {
  const open = S.todo.filter(t => !t.done), done = S.todo.filter(t => t.done);
  $('#todo-count').textContent = open.length ? String(open.length) : '';
  const row = t => `<li class="${t.done ? 'bought' : ''}">
      <label><input type="checkbox" data-todo-toggle="${esc(t.id)}" ${t.done ? 'checked' : ''}><span>${esc(t.name)}</span></label>
      <button class="x" type="button" data-todo-del="${esc(t.id)}" aria-label="Smazat ${esc(t.name)}">×</button></li>`;
  $('#todo-list').innerHTML = open.map(row).join('') + done.map(row).join('') || '<li class="empty">Žádné úkoly.</li>';
}
$('#todo-form').onsubmit = e => {
  e.preventDefault();
  const name = $('#todo-input').value.trim();
  if (!name) return;
  $('#todo-input').value = '';
  S.todo.push({ id: uid(), name, done: false, owner: '', created: new Date().toISOString(), _t: Date.now() });
  renderTodo(); save();
};
$('#todo-list').addEventListener('change', e => {
  const cb = e.target.closest('[data-todo-toggle]'); if (!cb) return;
  const t = S.todo.find(x => x.id === cb.dataset.todoToggle); if (!t) return;
  t.done = cb.checked; t._t = Date.now();
  renderTodo(); save();
});
$('#todo-list').addEventListener('click', e => {
  const id = e.target.closest('[data-todo-del]')?.dataset.todoDel; if (!id) return;
  S.todo = S.todo.filter(t => t.id !== id);
  renderTodo(); save();
});

/* ---------- Recipes (linked to the shopping list) ---------- */
function recipeIngredientsOf(recipeId) { return S.recipeIngredients.filter(i => i.recipeId === recipeId); }
function renderRecipes() {
  $('#recipes-count').textContent = S.recipes.length ? String(S.recipes.length) : '';
  $('#recipes-list').innerHTML = S.recipes.length ? S.recipes.map(r => {
    const ings = recipeIngredientsOf(r.id);
    return `<details class="recipe"><summary><b>${esc(r.name)}</b><small>${ings.length} ${ings.length === 1 ? 'surovina' : 'surovin'}</small></summary>
      ${r.notes ? `<p class="hint">${esc(r.notes)}</p>` : ''}
      <ul class="recipe-ings">${ings.map(i => `<li>${esc(i.name)}${i.qty ? ', ' + esc(i.qty) : ''}</li>`).join('') || '<li>Bez surovin.</li>'}</ul>
      <div class="actions">
        <button class="btn primary" type="button" data-recipe-tocart="${esc(r.id)}">Přidat do nákupu</button>
        <button class="btn danger" type="button" data-recipe-del="${esc(r.id)}">Smazat recept</button>
      </div></details>`;
  }).join('') : '<p class="empty">Zatím žádné recepty.</p>';
}
$('#recipes-list').addEventListener('click', e => {
  const toCart = e.target.closest('[data-recipe-tocart]');
  if (toCart) {
    const rid = toCart.dataset.recipeTocart, r = S.recipes.find(x => x.id === rid);
    const ings = recipeIngredientsOf(rid);
    let added = 0;
    for (const i of ings) {
      const name = canonicalName(i.qty ? `${i.name}, ${i.qty}` : i.name);
      if (S.groceries.some(g => g.status === 'open' && gkey(g.name) === gkey(name))) continue;
      S.groceries.push({ id: uid(), name, status: 'open', added: ymd(new Date()), bought: '' });
      added++;
    }
    renderGroceries(); save();
    toast(added ? `Přidáno do nákupu: ${added} ${added === 1 ? 'surovina' : 'surovin'} (${r?.name || ''}).` : 'Všechny suroviny už na nákupu jsou.');
    return;
  }
  const del = e.target.closest('[data-recipe-del]');
  if (del) {
    const rid = del.dataset.recipeDel;
    S.recipes = S.recipes.filter(r => r.id !== rid);
    S.recipeIngredients = S.recipeIngredients.filter(i => i.recipeId !== rid);
    renderRecipes(); save();
  }
});
$('#recipe-form').onsubmit = e => {
  e.preventDefault();
  const name = $('#recipe-name').value.trim();
  if (!name) return;
  const id = uid();
  const lines = $('#recipe-ings').value.split('\n').map(l => l.trim()).filter(Boolean);
  S.recipes.push({ id, name, notes: '' });
  for (const line of lines) {
    const [ingName, ...rest] = line.split(',');
    S.recipeIngredients.push({ id: uid(), recipeId: id, name: ingName.trim(), qty: rest.join(',').trim() });
  }
  $('#recipe-form').reset(); $('#recipe-add').open = false;
  renderRecipes(); save();
  toast(`Recept uložen: ${name}`);
};

function legendHtml() {
  return `<div class="legend">
    <span><span class="owner-dot d-martin"></span>Martin</span>
    <span><span class="owner-dot d-betka"></span>Bětka</span>
    <span><span class="owner-dot d-both"></span>Společně</span>
    <span><span class="free-key"></span>volno při přetahování</span></div>`;
}

function layoutSegs(segs) {
  segs.sort((a, b) => a.s - b.s || b.e - a.e);
  let lanes = [], cluster = [], clusterEnd = 0;
  const flush = () => { const n = Math.max(1, ...cluster.map(x => x.col + 1)); cluster.forEach(x => (x.n = n)); cluster = []; lanes = []; };
  for (const sg of segs) {
    if (cluster.length && sg.s >= clusterEnd) flush();
    let i = lanes.findIndex(end => end <= sg.s);
    if (i < 0) { i = lanes.length; lanes.push(0); }
    lanes[i] = sg.e; sg.col = i;
    cluster.push(sg); clusterEnd = Math.max(clusterEnd, sg.e);
  }
  if (cluster.length) flush();
}

function liveAssignments(ev) {
  return ev.sessionId ? sessionMembers(ev.sessionId) : [];
}

function dayEventsHtml(d) {
  const ds = new Date(d); ds.setHours(DAY_START, 0, 0, 0);
  const de = new Date(d); de.setHours(DAY_END, 0, 0, 0);
  const segs = S.events.filter(e => !e.allDay && e.start < +de && e.end > +ds)
    .map(e => ({ ev: e, s: Math.max(e.start, +ds), e: Math.min(e.end, +de) }));
  layoutSegs(segs);
  return segs.map(sg => {
    const top = (sg.s - ds) / 36e5 * HOUR_PX, h = Math.max(18, (sg.e - sg.s) / 36e5 * HOUR_PX - 2);
    const w = 100 / sg.n, left = sg.col * w;
    const pos = `top:${top}px;height:${h}px;left:calc(${left}% + 2px);width:calc(${w}% - 4px)`;
    const members = liveAssignments(sg.ev);
    if (members.length) {
      const a = members[0], ch = choreById(a.choreId);
      const names = members.map(m => choreById(m.choreId)?.name).filter(Boolean).join(', ') || sg.ev.title;
      const allPlanned = members.every(m => m.status === 'planned');
      return `<div class="ev chore o-${esc(a.owner)} ${a.status === 'done' ? 'is-done' : ''} ${members.length > 1 ? 'stacked' : ''}" draggable="${allPlanned}" data-assign="${esc(a.id)}" style="${pos}" tabindex="0">
        <b>${esc(names)}</b><span>${fmtTime(new Date(sg.ev.start))}, ${a.duration} min, ${esc(OWNERS[a.owner] || '')}${members.length > 1 ? ` · ${members.length}×` : ''}</span></div>`;
    }
    return `<div class="ev busy c-${calKey(sg.ev.calId) || 'x'}" style="${pos}" title="${esc(sg.ev.title)}, ${fmtTime(new Date(sg.ev.start))}–${fmtTime(new Date(sg.ev.end))}">${esc(sg.ev.title)}</div>`;
  }).join('') + previewHtml(d, ds);
}
function previewHtml(d, ds) {
  if (!ritualCardOn() || !sameDay(R.sugg.start, d)) return '';
  const st = R.sugg.start, top = (st - ds) / 36e5 * HOUR_PX, h = Math.max(22, R.sugg.dur / 60 * HOUR_PX - 2);
  return `<div class="ev chore preview o-${esc(R.sugg.owner)}" data-preview draggable="true" style="top:${top}px;height:${h}px;left:2px;right:2px" title="Klikni a naplánuj">
    <b>${esc(R.queue[R.i].ch.name)}</b><span>${fmtTime(st)}, ${R.sugg.dur} min, ${esc(OWNERS[R.sugg.owner])}</span></div>`;
}

function renderCal() {
  const cal = $('#cal');
  const prevScroll = cal.querySelector('.wk-scroll')?.scrollTop;
  if (S.view === 'month') { cal.innerHTML = legendHtml() + monthHtml(); return; }
  const { start } = viewRange();
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const today = startOfDay(new Date()), now = new Date();
  const hours = [...Array(DAY_END - DAY_START)].map((_, i) => `<div>${i ? DAY_START + i + ':00' : ''}</div>`).join('');
  const colH = (DAY_END - DAY_START) * HOUR_PX;
  cal.innerHTML = legendHtml() + `<div class="wk">
    <div class="wk-head"><div></div>${days.map(d => `<div class="dh ${sameDay(d, today) ? 'is-today' : ''}"><span>${WD[(d.getDay() + 6) % 7]}</span><b>${d.getDate()}.</b></div>`).join('')}</div>
    <div class="wk-allday"><div><small>celý den</small></div>${days.map(d => `<div class="ad">${S.events.filter(e => e.allDay && e.start < +addDays(d, 1) && e.end > +d)
      .map(e => `<div class="ev-ad" title="${esc(e.title)}">${esc(e.title)}</div>`).join('')}</div>`).join('')}</div>
    <div class="wk-scroll"><div class="wk-body"><div class="times">${hours}</div>
      ${days.map(d => {
        const ds = new Date(d); ds.setHours(DAY_START, 0, 0, 0);
        let pastH = 0;
        if (d < today) pastH = colH;
        else if (sameDay(d, today)) pastH = Math.min(colH, Math.max(0, (now - ds) / 36e5 * HOUR_PX));
        const nowLine = sameDay(d, today) && pastH > 0 && pastH < colH ? `<div class="now-line" style="top:${pastH}px"></div>` : '';
        return `<div class="col ${sameDay(d, today) ? 'is-today' : ''}" data-date="${ymd(d)}" style="height:${colH}px">
          ${pastH ? `<div class="past" style="height:${pastH}px"></div>` : ''}${nowLine}${dayEventsHtml(d)}</div>`;
      }).join('')}
    </div></div></div>`;
  const sc = cal.querySelector('.wk-scroll');
  sc.scrollTop = prevScroll ?? (16 - DAY_START) * HOUR_PX - 20;
  if (ritualCardOn()) showFree(R.sugg.owner);
}

function monthHtml() {
  const { start, month } = viewRange();
  const today = startOfDay(new Date());
  let h = `<div class="mo"><div class="mo-head">${WD.map(w => `<div>${w}</div>`).join('')}</div><div class="mo-grid">`;
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i), de = addDays(d, 1);
    const evs = S.events.filter(e => e.start < +de && e.end > +d).sort((a, b) => (b.allDay - a.allDay) || a.start - b.start);
    const chips = evs.slice(0, 5).map(e => {
      const members = liveAssignments(e);
      if (members.length) {
        const a = members[0];
        const names = members.map(m => choreById(m.choreId)?.name).filter(Boolean).join(', ') || e.title;
        return `<div class="mchip chore o-${esc(a.owner)} ${a.status === 'done' ? 'is-done' : ''}" draggable="${members.every(m => m.status === 'planned')}" data-assign="${esc(a.id)}" tabindex="0">${fmtTime(new Date(e.start))} ${esc(names)}</div>`;
      }
      return `<div class="mchip busy" title="${esc(e.title)}">${e.allDay ? '' : fmtTime(new Date(e.start)) + ' '}${esc(e.title)}</div>`;
    }).join('');
    h += `<div class="mcell ${d.getMonth() !== month.getMonth() ? 'other' : ''} ${sameDay(d, today) ? 'is-today' : ''}" data-date="${ymd(d)}">
      <button class="mnum" data-week="${ymd(d)}" title="Otevřít týden">${d.getDate()}</button>${chips}${evs.length > 5 ? `<div class="more">a ${evs.length - 5} další</div>` : ''}</div>`;
  }
  return h + '</div></div>';
}

/* ---------- Drag & drop ---------- */
function ownerCals(owner) {
  const keys = owner === 'martin' ? ['martin', 'both'] : owner === 'betka' ? ['betka', 'both'] : ['martin', 'betka', 'both'];
  return keys.map(k => S.config['cal_' + k]);
}
function busyFor(owner, from, to, excludeAssign) {
  const ids = ownerCals(owner);
  return S.events.filter(e => !e.allDay && !e.transparent && ids.includes(e.calId) && e.end > from && e.start < to && !(excludeAssign && e.assignId === excludeAssign));
}
function showFree(owner, excludeAssign) {
  document.querySelectorAll('.col').forEach(col => {
    const d = parseYmd(col.dataset.date);
    const ds = new Date(d); ds.setHours(DAY_START, 0, 0, 0);
    const de = new Date(d); de.setHours(DAY_END, 0, 0, 0);
    const busy = busyFor(owner, +ds, +de, excludeAssign).map(e => [Math.max(e.start, +ds), Math.min(e.end, +de)]).sort((a, b) => a[0] - b[0]);
    let cur = Math.max(+ds, Date.now());
    const gaps = [];
    for (const [s, e] of busy) { if (s > cur) gaps.push([cur, s]); cur = Math.max(cur, e); }
    if (+de > cur) gaps.push([cur, +de]);
    gaps.filter(([s, e]) => e - s >= SNAP * 60000).forEach(([s, e]) => {
      const div = document.createElement('div');
      div.className = 'free';
      div.style.top = ((s - ds) / 36e5 * HOUR_PX) + 'px';
      div.style.height = ((e - s) / 36e5 * HOUR_PX) + 'px';
      col.prepend(div);
    });
  });
}
function clearDragUi() {
  document.querySelectorAll('.free,.ghost').forEach(el => el.remove());
  document.querySelectorAll('.mcell.drop').forEach(el => el.classList.remove('drop'));
  document.querySelectorAll('.dragging').forEach(el => el.classList.remove('dragging'));
  document.querySelectorAll('.stack-target').forEach(el => el.classList.remove('stack-target'));
}
function minutesAt(col, clientY) {
  const y = clientY - col.getBoundingClientRect().top;
  const m = DAY_START * 60 + Math.round((y / HOUR_PX * 60) / SNAP) * SNAP;
  return Math.max(DAY_START * 60, Math.min(DAY_END * 60 - SNAP, m));
}

document.addEventListener('dragstart', e => {
  const pv = e.target.closest?.('[data-preview]');
  if (pv && ritualCardOn()) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'preview');
    S.drag = { type: 'preview' };
    setTimeout(() => { pv.classList.add('dragging'); showFree(R.sugg.owner); }, 0);
    return;
  }
  const tag = e.target.closest?.('[data-chore]');
  const blk = e.target.closest?.('[data-assign][draggable=true]');
  if (!tag && !blk) return;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', tag ? tag.dataset.chore : blk.dataset.assign);
  let owner;
  if (tag) { S.drag = { type: 'chore', id: tag.dataset.chore }; owner = (ritualCardOn() && R.queue[R.i].ch.id === tag.dataset.chore) ? R.sugg.owner : (choreById(tag.dataset.chore)?.lastOwner || 'both'); }
  else { const a = S.assignments.find(x => x.id === blk.dataset.assign); S.drag = { type: 'assign', id: a.id }; owner = a.owner; }
  const el = tag || blk;
  setTimeout(() => { el.classList.add('dragging'); if (S.view === 'week') showFree(owner, S.drag?.type === 'assign' ? S.drag.id : null); }, 0);
});
document.addEventListener('dragend', () => { clearDragUi(); setTimeout(() => (S.drag = null), 0); });

$('#cal').addEventListener('dragover', e => {
  if (!S.drag) return;
  const stackBlk = S.drag.type === 'chore' ? e.target.closest('.ev.chore[data-assign]') : null;
  if (stackBlk) {
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    document.querySelectorAll('.ghost').forEach(x => x.remove());
    document.querySelectorAll('.stack-target').forEach(x => x !== stackBlk && x.classList.remove('stack-target'));
    stackBlk.classList.add('stack-target');
    return;
  }
  document.querySelectorAll('.stack-target').forEach(x => x.classList.remove('stack-target'));
  const col = e.target.closest('.col'), cell = e.target.closest('.mcell');
  if (!col && !cell) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  if (col) {
    const m = minutesAt(col, e.clientY);
    let g = col.querySelector('.ghost');
    if (!g) { document.querySelectorAll('.ghost').forEach(x => x.remove()); g = document.createElement('div'); g.className = 'ghost'; g.innerHTML = '<span></span>'; col.appendChild(g); }
    g.style.top = ((m - DAY_START * 60) / 60 * HOUR_PX) + 'px';
    g.firstChild.textContent = `${Math.floor(m / 60)}:${pad(m % 60)}`;
  } else {
    document.querySelectorAll('.mcell.drop').forEach(x => x !== cell && x.classList.remove('drop'));
    cell.classList.add('drop');
  }
});
$('#cal').addEventListener('drop', e => {
  const d = S.drag;
  if (!d) return;
  const stackBlk = d.type === 'chore' ? e.target.closest('.ev.chore[data-assign]') : null;
  if (stackBlk) {
    e.preventDefault();
    clearDragUi();
    S.drag = null;
    const target = S.assignments.find(x => x.id === stackBlk.dataset.assign);
    if (target && target.status === 'planned') openAddToSession(d.id, target);
    return;
  }
  const col = e.target.closest('.col'), cell = e.target.closest('.mcell');
  if (!col && !cell) return;
  e.preventDefault();
  clearDragUi();
  S.drag = null;
  let start;
  if (col) {
    const m = minutesAt(col, e.clientY);
    start = parseYmd(col.dataset.date); start.setHours(0, m, 0, 0);
  } else {
    start = parseYmd(cell.dataset.date);
    if (d.type === 'assign') { const old = new Date(S.assignments.find(a => a.id === d.id).start); start.setHours(old.getHours(), old.getMinutes(), 0, 0); }
    else start.setHours(18, 0, 0, 0);
  }
  if (d.type === 'preview') {
    if (!ritualCardOn() || !col) return;
    R.sugg.start = start; R.sugg.manual = true;
    R.sugg.why = busyFor(R.sugg.owner, +start, +start + R.sugg.dur * 60000).length ? 'pozor, v tu dobu je v kalendáři jiná událost' : 'posunuto ručně';
    refreshCard();
  }
  else if (d.type === 'chore' && ritualCardOn() && R.queue.some(x => x.ch.id === d.id)) ritualDropPlan(d.id, start);
  else if (d.type === 'chore') openPlan({ choreId: d.id, start, timeKnown: !!col });
  else moveAssignment(d.id, start);
});

/* ---------- Plan dialog ---------- */
let dlgCtx = null;
$('#pd-durs').innerHTML = DURS.map(m => `<label><input type="radio" name="dur" value="${m}"><span>${m < 60 ? m + ' min' : (m / 60).toString().replace('.', ',') + ' h'}</span></label>`).join('');

function defaultStart() {
  const t = new Date();
  const d = t.getHours() < 17 ? startOfDay(t) : addDays(startOfDay(t), 1);
  if (S.view === 'week' && d < S.anchor) { const a = new Date(S.anchor); a.setHours(18, 0, 0, 0); return a; }
  d.setHours(18, 0, 0, 0); return d;
}
function pdMembersHtml(members) {
  return members.map(m => {
    const mch = choreById(m.choreId);
    return `<div class="pd-member ${m.status === 'done' ? 'done' : ''}">
      <span class="pdm-name">${esc(mch?.name || '')}</span>
      ${m.status === 'planned'
        ? `<button class="tick" type="button" data-pdm-done="${esc(m.id)}" title="Hotovo" aria-label="Hotovo: ${esc(mch?.name || '')}"></button>
           <button class="xbtn" type="button" data-pdm-remove="${esc(m.id)}" title="Odebrat z bloku" aria-label="Odebrat z bloku: ${esc(mch?.name || '')}"></button>`
        : '<span class="tick is-on" aria-label="Hotovo"></span>'}
    </div>`;
  }).join('');
}
function openPlan({ choreId, start, assignId, owner: ownerHint, dur: durHint, onSaved }) {
  const a = assignId ? S.assignments.find(x => x.id === assignId) : null;
  const members = a ? sessionMembers(sessionKey(a)) : null;
  const isSession = !!members && members.length > 1;
  const ch = choreById(isSession ? members[0].choreId : (a ? a.choreId : choreId));
  if (!ch) return;
  dlgCtx = { ch, a, key: a ? sessionKey(a) : null, onSaved };
  document.querySelectorAll('#pd-owners input').forEach(i => (i.disabled = false));
  $('#pd-date').disabled = false; $('#pd-time').disabled = false;
  const st = a ? new Date(a.start) : (start || defaultStart());
  const owner = a ? a.owner : (ownerHint || ch.lastOwner);
  const dur = a ? a.duration : (durHint || Number(ch.lastDuration) || 30);
  if (isSession) {
    const names = members.map(m => choreById(m.choreId)?.name).filter(Boolean);
    $('#pd-title').textContent = `Blok: ${names.length} práce`;
    $('#pd-sub').textContent = names.join(', ');
    $('#pd-members').hidden = false;
    $('#pd-members').innerHTML = pdMembersHtml(members);
    $('#pd-dur-legend').textContent = 'Celková délka bloku';
  } else {
    $('#pd-title').textContent = ch.name;
    const last = parseYmd(ch.lastDone);
    $('#pd-sub').textContent = [FREQ[ch.freq], last ? `naposledy ${fmtDay(last)}` : 'zatím nikdy hotovo'].filter(Boolean).join(', ');
    $('#pd-members').hidden = true; $('#pd-members').innerHTML = '';
    $('#pd-dur-legend').textContent = 'Jak dlouho';
  }
  document.querySelectorAll('#pd-owners input').forEach(i => (i.checked = i.value === owner));
  $('#pd-date').value = ymd(st);
  $('#pd-time').value = `${pad(st.getHours())}:${pad(st.getMinutes())}`;
  setDur(dur);
  $('#pd-remove').hidden = !a || a.status !== 'planned' || isSession;
  $('#pd-done').hidden = !a || a.status !== 'planned' || isSession;
  $('#pd-save').hidden = !!a && a.status !== 'planned';
  $('#pd-save').textContent = a ? (isSession ? 'Uložit čas a délku bloku' : 'Uložit změny') : 'Naplánovat';
  $('#pd-save').disabled = false;
  checkConflicts();
  $('#plan-dlg').showModal();
  (owner ? $('#pd-save') : $('#pd-owners input')).focus();
}
function refreshSessionDialog() {
  if (!dlgCtx?.key) return;
  const members = sessionMembers(dlgCtx.key);
  if (members.length <= 1) { $('#plan-dlg').close(); return; }
  $('#pd-sub').textContent = members.map(m => choreById(m.choreId)?.name).filter(Boolean).join(', ');
  $('#pd-members').innerHTML = pdMembersHtml(members);
}
function openAddToSession(choreId, target) {
  const ch = choreById(choreId);
  if (!ch) return;
  const existing = sessionMembers(sessionKey(target));
  const names = existing.map(m => choreById(m.choreId)?.name).filter(Boolean);
  const suggestedTotal = Math.min(600, existing.reduce((s, m) => s + (Number(m.duration) || 0), 0) + (Number(ch.lastDuration) || 30));
  dlgCtx = { addToSession: { ch, target } };
  $('#pd-title').textContent = 'Přidat do bloku';
  $('#pd-sub').textContent = `${names.join(', ')} + ${ch.name}`;
  $('#pd-members').hidden = true; $('#pd-members').innerHTML = '';
  $('#pd-dur-legend').textContent = 'Celková délka bloku';
  document.querySelectorAll('#pd-owners input').forEach(i => { i.checked = i.value === target.owner; i.disabled = true; });
  const st = new Date(target.start);
  $('#pd-date').value = ymd(st); $('#pd-date').disabled = true;
  $('#pd-time').value = `${pad(st.getHours())}:${pad(st.getMinutes())}`; $('#pd-time').disabled = true;
  setDur(suggestedTotal);
  $('#pd-warn').textContent = '';
  $('#pd-remove').hidden = true; $('#pd-done').hidden = true;
  $('#pd-save').hidden = false; $('#pd-save').textContent = 'Přidat do bloku';
  $('#pd-save').disabled = false;
  $('#plan-dlg').showModal();
  $('#pd-dur').focus();
}
async function addToSession(ch, target, totalDur) {
  const key = sessionKey(target);
  if (!target.sessionId) { target.sessionId = key; target._t = Date.now(); }
  const row = { id: uid(), choreId: ch.id, owner: target.owner, start: target.start, duration: totalDur, calendarId: target.calendarId, eventId: target.eventId, status: 'planned', sessionId: key, created: new Date().toISOString(), _t: Date.now() };
  const existing = sessionMembers(key);
  for (const m of existing) { m.duration = totalDur; m._t = Date.now(); }
  const members = [...existing, row];
  syncState('Zapisuji…');
  const b = eventBodyFor(members.map(m => ({ a: m, ch: choreById(m.choreId) })));
  const ev = await api(`${CAL}/calendars/${enc(target.calendarId)}/events/${enc(target.eventId)}`, { method: 'PATCH', body: JSON.stringify({ summary: b.summary, description: b.description, end: b.end }) });
  S.assignments.push(row);
  ch.lastOwner = target.owner; ch.lastDuration = totalDur; ch._t = Date.now();
  upsertLocalEvent(ev, target.calendarId);
  render(); save(); queueReminders(target.start);
  toast(`Přidáno do bloku: ${ch.name}`);
}
function setDur(m) {
  $('#pd-dur').value = m;
  document.querySelectorAll('#pd-durs input').forEach(i => (i.checked = Number(i.value) === Number(m)));
}
function readDlg() {
  const owner = document.querySelector('#pd-owners input:checked')?.value;
  const dur = Number($('#pd-dur').value);
  const date = parseYmd($('#pd-date').value);
  const [hh, mm] = ($('#pd-time').value || '').split(':').map(Number);
  if (!date || isNaN(hh)) return { owner, dur };
  const start = new Date(date); start.setHours(hh, mm || 0, 0, 0);
  return { owner, dur, start };
}
function checkConflicts() {
  if (dlgCtx?.addToSession) { $('#pd-warn').textContent = ''; return; }
  const { owner, dur, start } = readDlg();
  const w = $('#pd-warn');
  if (!owner || !start || !dur) { w.textContent = ''; return; }
  const clash = busyFor(owner, +start, +start + dur * 60000, dlgCtx?.a?.id);
  w.textContent = clash.length ? `V tu dobu je v kalendáři: ${clash.slice(0, 3).map(e => e.title).join(', ')}` : '';
}
$('#pd-durs').addEventListener('change', e => { $('#pd-dur').value = e.target.value; checkConflicts(); });
$('#pd-dur').addEventListener('input', () => { setDur($('#pd-dur').value); checkConflicts(); });
['#pd-date', '#pd-time'].forEach(s => $(s).addEventListener('change', checkConflicts));
$('#pd-owners').addEventListener('change', checkConflicts);
$('#pd-cancel').onclick = () => $('#plan-dlg').close();
$('#plan-dlg').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('#pd-save').click(); } });

$('#pd-save').onclick = async () => {
  const { owner, dur, start } = readDlg();
  if (!(dur >= 5)) { toast('Zadej délku aspoň 5 minut.', 'err'); return; }
  if (dlgCtx?.addToSession) {
    $('#pd-save').disabled = true;
    try { await addToSession(dlgCtx.addToSession.ch, dlgCtx.addToSession.target, dur); $('#plan-dlg').close(); }
    catch (e) { handleErr(e, 'Přidání do bloku selhalo'); }
    $('#pd-save').disabled = false;
    return;
  }
  if (!owner) { toast('Vyber, kdo práci udělá.', 'err'); return; }
  if (!start) { toast('Vyplň den a čas.', 'err'); return; }
  const { ch, a } = dlgCtx;
  $('#pd-save').disabled = true;
  try {
    if (a) await updateAssignment(a, owner, start, dur);
    else await createAssignment(ch, owner, start, dur, !!dlgCtx.onSaved);
    $('#plan-dlg').close();
    dlgCtx.onSaved?.();
  } catch (e) { handleErr(e, 'Zápis do kalendáře selhal'); }
  $('#pd-save').disabled = false;
};
$('#pd-members').addEventListener('click', e => {
  const doneBtn = e.target.closest('[data-pdm-done]'), rmBtn = e.target.closest('[data-pdm-remove]');
  if (!doneBtn && !rmBtn) return;
  const id = doneBtn ? doneBtn.dataset.pdmDone : rmBtn.dataset.pdmRemove;
  const m = S.assignments.find(x => x.id === id);
  if (!m) return;
  if (doneBtn) tickAssignment(m, null);
  else removeAssignment(m, 'removed').catch(err => handleErr(err, 'Odebrání z bloku selhalo'));
  refreshSessionDialog();
});
$('#pd-remove').onclick = async () => {
  const { a } = dlgCtx;
  try { await removeAssignment(a); $('#plan-dlg').close(); } catch (e) { handleErr(e, 'Odebrání z kalendáře selhalo'); }
};
$('#pd-done').onclick = () => {
  const { a } = dlgCtx;
  $('#plan-dlg').close();
  tickAssignment(a, null);
};

/* ---------- Actions ---------- */
async function createAssignment(ch, owner, start, dur, quiet) {
  const calId = S.config['cal_' + owner];
  if (!calId) throw new Error('Chybí přiřazení kalendáře v nastavení');
  const a = { id: uid(), choreId: ch.id, owner, start: start.toISOString(), duration: dur, calendarId: calId, eventId: '', status: 'planned', sessionId: '', created: new Date().toISOString(), _t: Date.now() };
  syncState('Zapisuji…');
  const ev = await api(`${CAL}/calendars/${enc(calId)}/events`, { method: 'POST', body: JSON.stringify(eventBodyFor([{ ch, a }])) });
  a.eventId = ev.id;
  S.assignments.push(a);
  ch.lastOwner = owner; ch.lastDuration = dur; ch._t = Date.now();
  upsertLocalEvent(ev, calId);
  render(); save(); queueReminders(start);
  if (!quiet) toast(`Naplánováno: ${ch.name}, ${fmtDayLong(start)} v ${fmtTime(start)}`);
  return a;
}
async function updateAssignment(a, owner, start, dur) {
  const members = sessionMembers(sessionKey(a));
  syncState('Zapisuji…');
  const newCal = S.config['cal_' + owner];
  if (newCal && newCal !== a.calendarId) {
    await api(`${CAL}/calendars/${enc(a.calendarId)}/events/${enc(a.eventId)}/move?destination=${enc(newCal)}`, { method: 'POST' });
    for (const m of members) m.calendarId = newCal;
  }
  const oldStart = a.start;
  for (const m of members) Object.assign(m, { owner, start: start.toISOString(), duration: dur, _t: Date.now() });
  const b = eventBodyFor(members.map(m => ({ a: m, ch: choreById(m.choreId) })));
  const ev = await api(`${CAL}/calendars/${enc(a.calendarId)}/events/${enc(a.eventId)}`, { method: 'PATCH', body: JSON.stringify({ start: b.start, end: b.end }) });
  for (const m of members) { const mch = choreById(m.choreId); if (mch) { mch.lastOwner = owner; mch.lastDuration = dur; mch._t = Date.now(); } }
  upsertLocalEvent(ev, a.calendarId);
  render(); save(); queueReminders(oldStart, start);
  toast('Změny uloženy.');
}
async function moveAssignment(id, start) {
  const a = S.assignments.find(x => x.id === id);
  if (!a || +new Date(a.start) === +start) return;
  try { await updateAssignment(a, a.owner, start, a.duration); }
  catch (e) { handleErr(e, 'Přesun se nepovedl'); }
}
async function removeAssignment(a, status = 'removed') {
  const siblings = sessionMembers(sessionKey(a)).filter(x => x.id !== a.id);
  syncState('Zapisuji…');
  if (siblings.length) {
    // leaving a shared block: the event stays for whoever's left, just drop this chore from it
    try {
      const b = eventBodyFor(siblings.map(m => ({ a: m, ch: choreById(m.choreId) })));
      const ev = await api(`${CAL}/calendars/${enc(a.calendarId)}/events/${enc(a.eventId)}`, { method: 'PATCH', body: JSON.stringify({ summary: b.summary, description: b.description }) });
      upsertLocalEvent(ev, a.calendarId);
    } catch (e) { if (e.status !== 404 && e.status !== 410) throw e; }
  } else {
    try { await api(`${CAL}/calendars/${enc(a.calendarId)}/events/${enc(a.eventId)}`, { method: 'DELETE' }); }
    catch (e) { if (e.status !== 404 && e.status !== 410) throw e; }
    S.events = S.events.filter(e => e.id !== a.eventId);
  }
  a.status = status; a._t = Date.now();
  render(); save(); queueReminders(a.start);
  toast(status === 'missed' ? `Nevadí, ${choreById(a.choreId)?.name || 'práce'} je zpět v seznamu.` : 'Odebráno z kalendáře. Práce je zpět v seznamu.');
}
const logKey = e => `${e.date}|${e.choreId}|${e.assignmentId}`;
function markDoneNow(ch, btn, quiet) {
  const prev = ch.lastDone;
  const entry = { date: ymd(new Date()), choreId: ch.id, choreName: ch.name, owner: ch.lastOwner || '', assignmentId: '' };
  ch.lastDone = entry.date; ch._t = Date.now(); S.log.push(entry);
  if (btn) { btn.classList.add('ticked'); celebrate(btn); }
  save();
  if (quiet) return;
  leaveThen(btn?.closest('li'), render);
  toast(`Hotovo: ${ch.name}`, '', { label: 'Vrátit', fn: () => { ch.lastDone = prev; ch._t = Date.now(); S.log = S.log.filter(x => x !== entry); S.logRemoved.add(logKey(entry)); render(); save(); } });
}
function skipChore(ch, btn, quiet) {
  const prev = ch.skipFrom;
  ch.skipFrom = ymd(new Date()); ch._t = Date.now();
  save();
  if (quiet) return;
  leaveThen(btn?.closest('li'), render);
  toast(`Vynecháno, znovu nabídnuto příští týden: ${ch.name}`, '', { label: 'Vrátit', fn: () => { ch.skipFrom = prev; ch._t = Date.now(); render(); save(); } });
}
/* Tick a planned chore: sheet + ✓ in the calendar title, so the other one sees it in both places */
function tickAssignment(a, btn) {
  const ch = choreById(a.choreId);
  const prevDone = ch?.lastDone;
  completeAssignment(a, assignEnd(a) <= Date.now() ? new Date(a.start) : new Date());
  if (btn) { btn.classList.add('ticked'); celebrate(btn); }
  save(); setEventTitle(a); queueReminders(a.start);
  leaveThen(btn?.closest('li'), render);
  toast(`Hotovo: ${ch?.name || ''}`, '', { label: 'Vrátit', fn: () => {
    a.status = 'planned'; a._t = Date.now();
    if (ch) { ch.lastDone = prevDone; ch._t = Date.now(); }
    const gone = S.log.filter(x => x.assignmentId === a.id);
    gone.forEach(x => S.logRemoved.add(logKey(x)));
    S.log = S.log.filter(x => x.assignmentId !== a.id);
    render(); save(); setEventTitle(a); queueReminders(a.start);
  } });
}
async function setEventTitle(a) {
  if (!a.eventId) return;
  const members = sessionMembers(sessionKey(a)).map(x => ({ a: x, ch: choreById(x.choreId) })).filter(m => m.ch);
  if (!members.length) return;
  try {
    const b = eventBodyFor(members);
    const ev = await api(`${CAL}/calendars/${enc(a.calendarId)}/events/${enc(a.eventId)}`, { method: 'PATCH', body: JSON.stringify({ summary: b.summary }) });
    upsertLocalEvent(ev, a.calendarId);
  } catch (e) { if (e.status !== 404 && e.status !== 410) handleErr(e, 'Úprava události v kalendáři selhala'); }
}

/* ---------- Evening reminder: one small event 30 min after the last chore of the day ---------- */
const dirtyDays = new Set();
let remTimer = null;
function queueReminders(...starts) {
  if (S.config.reminders === 'off') return;
  starts.filter(Boolean).forEach(st => dirtyDays.add(ymd(new Date(st))));
  clearTimeout(remTimer);
  remTimer = setTimeout(flushReminders, 1500);
}
async function flushReminders() {
  const days = [...dirtyDays]; dirtyDays.clear();
  for (const day of days) {
    try { await reconcileReminder(day); }
    catch (e) { if (!(e instanceof AuthError)) console.error('reminder', e); }
  }
}
async function reconcileReminder(day) {
  const d0 = parseYmd(day), d1 = addDays(d0, 2);
  for (const k of ['martin', 'betka', 'both']) {
    const calId = S.config['cal_' + k];
    if (!calId) continue;
    const open = S.config.reminders === 'off' ? [] : S.assignments.filter(a => a.status === 'planned' && a.owner === k && ymd(new Date(a.start)) === day);
    const existing = (await listEvents(calId, { privateExtendedProperty: 'hpReminderDay=' + day, timeMin: d0.toISOString(), timeMax: d1.toISOString() }))
      .filter(ev => ev.extendedProperties?.private?.hpOwner === k);
    const del = ev => api(`${CAL}/calendars/${enc(calId)}/events/${enc(ev.id)}`, { method: 'DELETE' }).catch(() => {});
    if (!open.length) { for (const ev of existing) await del(ev); continue; }
    const at = new Date(Math.max(...open.map(assignEnd)) + 30 * 60000);
    const when = { start: { dateTime: at.toISOString(), timeZone: TZ }, end: { dateTime: new Date(+at + 10 * 60000).toISOString(), timeZone: TZ } };
    const [first, ...rest] = existing;
    for (const ev of rest) await del(ev);
    if (first) {
      if (+new Date(first.start.dateTime) !== +at) await api(`${CAL}/calendars/${enc(calId)}/events/${enc(first.id)}`, { method: 'PATCH', body: JSON.stringify(when) });
    } else if (+at > Date.now()) {
      await api(`${CAL}/calendars/${enc(calId)}/events`, { method: 'POST', body: JSON.stringify({
        summary: '✓ Odškrtnout dnešní práce',
        description: `Odškrtni, co je hotové: ${location.origin}${location.pathname}`,
        transparency: 'transparent',
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
        extendedProperties: { private: { hpReminder: '1', hpReminderDay: day, hpOwner: k } },
        ...when
      }) });
    }
  }
}

/* ---------- Little celebrations ---------- */
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const confettiColors = () => ['--martin', '--betka', '--both'].map(v => getComputedStyle(document.documentElement).getPropertyValue(v).trim()).concat(['#ffcc00', '#ff9500', '#af52de']);
function confettiAt(x, y, n = 14) {
  if (reducedMotion()) return;
  const cols = confettiColors();
  for (let i = 0; i < n; i++) {
    const el = document.createElement('i');
    el.className = 'confetti';
    const ang = Math.random() * Math.PI * 2, dist = 30 + Math.random() * 45;
    el.style.cssText = `left:${x - 4}px;top:${y - 6}px;background:${cols[i % cols.length]};--dx:${Math.cos(ang) * dist}px;--dy:${Math.sin(ang) * dist - 18}px;--r:${Math.random() * 540 - 270}deg;--t:${.6 + Math.random() * .35}s;width:${5 + Math.random() * 4}px;height:${7 + Math.random() * 6}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }
}
function celebrate(el) {
  const r = el?.getBoundingClientRect?.();
  if (r) confettiAt(r.left + r.width / 2, r.top + r.height / 2);
}
function bigConfetti() {
  if (reducedMotion()) return;
  const cols = confettiColors();
  for (let i = 0; i < 90; i++) {
    const el = document.createElement('i');
    el.className = 'confetti fall';
    el.style.cssText = `left:${Math.random() * 100}vw;top:-12px;background:${cols[i % cols.length]};--dx:${Math.random() * 160 - 80}px;--r:${Math.random() * 900 - 450}deg;--t:${1.8 + Math.random() * 1.4}s;animation-delay:${Math.random() * .5}s`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }
}
function leaveThen(li, then) {
  if (!li || reducedMotion()) { then(); return; }
  setTimeout(() => { li.classList.add('leaving'); setTimeout(then, 280); }, 260);
}

/* Clicks */
document.addEventListener('click', e => {
  if (e.target.closest('#ritual')) return;
  if (e.target.closest('[data-preview]')) { $('#r-card [data-r="plan"]')?.click(); return; }
  const act = e.target.closest('[data-act]');
  if (act) {
    const ch = choreById(act.closest('[data-chore]').dataset.chore);
    if (act.dataset.act === 'done') markDoneNow(ch, act); else skipChore(ch, act);
    return;
  }
  const done = e.target.closest('[data-assign-done]');
  if (done) {
    const a = S.assignments.find(x => x.id === done.dataset.assignDone);
    if (a && a.status === 'planned') tickAssignment(a, done);
    return;
  }
  const no = e.target.closest('[data-confirm-no]');
  if (no) {
    const a = S.assignments.find(x => x.id === no.dataset.confirmNo);
    if (a) removeAssignment(a, 'missed').catch(err => handleErr(err, 'Úprava kalendáře selhala'));
    return;
  }
  const wk = e.target.closest('[data-week]');
  if (wk) { S.view = 'week'; S.anchor = mondayOf(parseYmd(wk.dataset.week)); refreshView(); return; }
  const tag = e.target.closest('[data-chore]');
  if (tag) { openPlan({ choreId: tag.dataset.chore }); return; }
  const blk = e.target.closest('[data-assign]');
  if (blk) openPlan({ assignId: blk.dataset.assign });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.closest('dialog')) return;
  const tag = e.target.closest?.('[data-chore]'), blk = e.target.closest?.('[data-assign]');
  if (tag && e.target === tag) openPlan({ choreId: tag.dataset.chore });
  else if (blk && e.target === blk) openPlan({ assignId: blk.dataset.assign });
});

/* ---------- Navigation ---------- */
async function refreshView() {
  render();
  try { syncState('Načítám…'); await loadView(); render(); syncState('Aktuální'); }
  catch (e) { handleErr(e, 'Načtení kalendáře selhalo'); }
}
async function refreshAll() {
  try {
    syncState('Načítám…');
    await ensureTabs();
    await loadSheet();
    await syncFromCalendar();
    await loadView();
    render(); syncState('Aktuální');
  } catch (e) { handleErr(e, 'Synchronizace selhala'); }
}
$('#prev').onclick = () => { S.anchor = S.view === 'month' ? new Date(S.anchor.getFullYear(), S.anchor.getMonth() - 1, 1) : addDays(S.anchor, -7); refreshView(); };
$('#next').onclick = () => { S.anchor = S.view === 'month' ? new Date(S.anchor.getFullYear(), S.anchor.getMonth() + 1, 1) : addDays(S.anchor, 7); refreshView(); };
$('#go-today').onclick = () => { S.anchor = S.view === 'month' ? new Date() : mondayOf(new Date()); refreshView(); };
$('#view-toggle').onclick = e => {
  const v = e.target.closest('button')?.dataset.view;
  if (!v || v === S.view) return;
  S.view = v;
  S.anchor = v === 'month' ? new Date(S.anchor.getFullYear(), S.anchor.getMonth(), Math.min(S.anchor.getDate() + 3, 28)) : mondayOf(viewRange().month || S.anchor);
  if (v === 'week' && S.anchor.getMonth() === new Date().getMonth()) S.anchor = defaultAnchor();
  refreshView();
};
$('#refresh').onclick = refreshAll;

/* ---------- Settings ---------- */
function calSelectsHtml(prefix) {
  const guess = { martin: /martin/i, betka: /b[eě]t|alž|alz|beta/i, both: /oba|spol|both|my\b|společ/i };
  return ['martin', 'betka', 'both'].map(k => {
    const cur = S.config['cal_' + k] || (S.calendars.find(c => guess[k].test(c.summaryOverride || c.summary)) || {}).id || '';
    return `<label><span class="owner-dot d-${k}"></span>${k === 'both' ? 'Společný kalendář (oba)' : 'Kalendář – ' + OWNERS[k]}
      <select id="${prefix}-${k}"><option value="">Vyber kalendář…</option>${S.calendars.map(c =>
        `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${esc(c.summaryOverride || c.summary)}</option>`).join('')}</select></label>`;
  }).join('');
}
function readCalSelects(prefix) {
  const v = {};
  for (const k of ['martin', 'betka', 'both']) { v[k] = $(`#${prefix}-${k}`).value; if (!v[k]) return null; }
  return v;
}
$('#settings-btn').onclick = async () => {
  try { if (!S.calendars.length) await loadCalendarList(); } catch (e) { handleErr(e, 'Načtení kalendářů selhalo'); return; }
  $('#set-cals').innerHTML = calSelectsHtml('set');
  $('#set-sheet').href = `https://docs.google.com/spreadsheets/d/${S.sheetId}/edit`;
  $('#set-rem').checked = S.config.reminders !== 'off';
  $('#set-change-sheet').hidden = false;
  $('#set-change-sheet-form').hidden = true;
  $('#settings-dlg').showModal();
};
$('#set-close').onclick = () => $('#settings-dlg').close();
$('#set-signout').onclick = signOut;
$('#set-change-sheet').onclick = () => {
  $('#set-change-sheet').hidden = true;
  $('#set-change-sheet-form').hidden = false;
  $('#set-change-sheet-link').value = '';
  $('#set-change-sheet-link').focus();
};
$('#set-change-sheet-form').onsubmit = e => {
  e.preventDefault();
  const id = extractSheetId($('#set-change-sheet-link').value);
  if (!id) { toast('To nevypadá jako odkaz na tabulku ani ID.', 'err'); return; }
  if (id === S.sheetId) { $('#settings-dlg').close(); return; }
  S.sheetId = id; store('set', 'hp_sheet', S.sheetId);
  $('#settings-dlg').close();
  S.booted = false;
  boot();
};
$('#set-save').onclick = async () => {
  const v = readCalSelects('set');
  if (!v) { toast('Vyber kalendář pro všechny tři role.', 'err'); return; }
  for (const k in v) S.config['cal_' + k] = v[k];
  const remWas = S.config.reminders !== 'off';
  S.config.reminders = $('#set-rem').checked ? 'on' : 'off';
  if (remWas !== $('#set-rem').checked) {
    const days = [...new Set(S.assignments.filter(a => a.status === 'planned' && assignEnd(a) > Date.now()).map(a => ymd(new Date(a.start))))];
    if (S.config.reminders === 'on') queueReminders(...days.map(parseYmd));
    else { days.forEach(d => dirtyDays.add(d)); flushReminders(); }
  }
  $('#settings-dlg').close();
  await save(); refreshAll();
};

/* ---------- Suggested times ---------- */
const modeOf = arr => { const m = new Map(); arr.forEach(v => m.set(v, (m.get(v) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0]; };
const otherOf = o => o === 'martin' ? 'betka' : o === 'betka' ? 'martin' : null;
function otherAway(owner, from, to) {
  const o = otherOf(owner), id = o && S.config['cal_' + o];
  return !!id && S.events.some(e => e.calId === id && !e.allDay && !e.transparent && !e.assignId && e.start <= from && e.end >= to);
}
function plannedOn(owner, day) {
  return S.assignments.filter(a => a.status === 'planned' && a.owner === owner && sameDay(new Date(a.start), day)).length;
}
function suggestOwner(ch, weekStart) {
  const hist = S.assignments.filter(a => a.choreId === ch.id && (a.status === 'done' || a.status === 'planned')).slice(-8);
  const fromHist = modeOf(hist.map(a => a.owner)) || ch.lastOwner;
  if (fromHist) return fromHist;
  const wkEnd = addDays(weekStart, 7);
  const load = o => S.assignments.filter(a => a.status === 'planned' && a.owner === o && new Date(a.start) >= weekStart && new Date(a.start) < wkEnd).length;
  return load('betka') < load('martin') ? 'betka' : 'martin';
}
function suggestSlot(ch, weekStart, owner, durOverride) {
  const hist = S.assignments.filter(a => a.choreId === ch.id && (a.status === 'done' || a.status === 'planned')).slice(-8);
  const dur = durOverride || Number(ch.lastDuration) || modeOf(hist.map(a => a.duration)) || 30;
  const prefDay = hist.length ? modeOf(hist.map(a => (new Date(a.start).getDay() + 6) % 7)) : null;
  const mins = hist.map(a => { const d = new Date(a.start); return d.getHours() * 60 + d.getMinutes(); }).sort((a, b) => a - b);
  const prefMin = mins.length ? mins[Math.floor(mins.length / 2)] : null;
  let best = null;
  for (let i = 0; i < 7; i++) {
    const day = addDays(weekStart, i), weekend = i >= 5;
    const [from, to] = weekend ? [9 * 60, 20 * 60] : [17 * 60, 21 * 60 + 30];
    const target = prefMin != null && prefMin >= from && prefMin < to ? prefMin : (weekend ? 10 * 60 : 18 * 60);
    const load = plannedOn(owner, day);
    const dayCost = prefDay != null ? Math.min(Math.abs(i - prefDay), 7 - Math.abs(i - prefDay)) * 120 : i * 4;
    for (let m = from; m + dur <= to; m += SNAP) {
      const st = new Date(day); st.setHours(0, m, 0, 0);
      const en = +st + dur * 60000;
      if (+st < Date.now() || busyFor(owner, +st, en).length) continue;
      const away = otherAway(owner, +st, en);
      const score = Math.abs(m - target) + load * 50 + dayCost - (away ? 45 : 0);
      if (!best || score < best.score) best = { score, start: st, away };
    }
  }
  const start = best?.start || (() => { const d = new Date(weekStart); d.setHours(18, 0, 0, 0); return d; })();
  const why = !best ? 'v kalendáři nic volného nevidím, uprav čas' : best.away ? `${OWNERS[otherOf(owner)]} je v tu dobu pryč` : hist.length ? 'podle toho, kdy to obvykle děláte' : 'volné místo v kalendáři';
  return { owner, dur, start, why };
}

/* ---------- Weekend ritual ---------- */
const R = { open: false, step: 'review', queue: [], i: 0, anchor: null, owner: null, sugg: null, tally: { planned: 0, done: 0, skipped: 0 } };
function ritualQueue(anchor) {
  const horizon = addDays(anchor, 7), today = startOfDay(new Date());
  const fo = { weekly: 0, biweekly: 1, monthly: 2 };
  return S.chores.filter(ch => ch.active && !plannedFor(ch.id))
    .map(ch => { const { date, fresh } = choreDue(ch); return { ch, date, fresh, overdue: !fresh && date <= today }; })
    .filter(x => x.date < horizon)
    .sort((a, b) => (b.overdue - a.overdue) || ((fo[a.ch.freq] ?? 3) - (fo[b.ch.freq] ?? 3)) || a.ch.id.localeCompare(b.ch.id, 'cs', { numeric: true }));
}
async function openRitual() {
  R.anchor = defaultAnchor();
  S.view = 'week'; S.anchor = R.anchor;
  Object.assign(R, { open: true, step: 'review', i: 0, tally: { planned: 0, done: 0, skipped: 0 } });
  store('set', 'hp_ritual', ymd(R.anchor));
  setMobTab('plan');
  $('#ritual').hidden = false; $('.side').classList.add('ritual-on'); $('.side').scrollTop = 0;
  $('#r-card').innerHTML = '<p class="r-kicker">Načítám týden…</p>';
  try { await loadView(); } catch (e) { handleErr(e, 'Načtení kalendáře selhalo'); }
  render();
  R.queue = ritualQueue(R.anchor);
  showRitual();
}
function closeRitual() {
  R.open = false; $('#ritual').hidden = true; $('.side').classList.remove('ritual-on');
  render(); $('#ritual-btn').focus();
}
function swapCard(html, then) {
  const card = $('#r-card');
  const put = () => { card.className = 'r-card in'; card.innerHTML = html; then?.(); card.querySelector('[data-r-focus]')?.focus(); };
  if (reducedMotion() || !card.innerHTML.trim()) { put(); return; }
  card.className = 'r-card out';
  setTimeout(put, 200);
}
function reviewHtml() {
  const to = R.anchor, from = addDays(to, -7);
  const done = S.log.filter(e => { const d = parseYmd(e.date); return d && d >= from && d < to; });
  const by = k => done.filter(e => e.owner === k).length;
  const parts = [['martin', by('martin')], ['betka', by('betka')], ['both', by('both')]];
  const rest = done.length - parts.reduce((s, p) => s + p[1], 0);
  const n = R.queue.length;
  const pend = awaitingConfirm();
  const word = c => c === 1 ? 'práci' : c >= 2 && c <= 4 ? 'práce' : 'prací';
  return `<p class="r-kicker">Ohlédnutí za týdnem ${fmtDay(from)} – ${fmtDay(addDays(to, -1))}</p>
    ${done.length ? `<h2>Spolu jste zvládli</h2><div class="r-big">${done.length} ${word(done.length)}</div>
      <div class="r-bar" role="img" aria-label="Martin ${parts[0][1]}, Bětka ${parts[1][1]}, společně ${parts[2][1]}">
        ${parts.filter(p => p[1]).map(([k, c], j) => `<i style="width:${c / done.length * 100}%;background:var(--${k});animation-delay:${j * .12}s"></i>`).join('')}
        ${rest > 0 ? `<i style="width:${rest / done.length * 100}%;background:var(--muted)"></i>` : ''}</div>
      <div class="r-legend">${parts.map(([k, c]) => `<span><span class="owner-dot d-${k}"></span>${OWNERS[k]} ${c}</span>`).join('')}</div>`
    : `<h2>Nový týden, čistý štít</h2><p class="r-meta">Minulý týden nic odškrtnutého. Teď to rozjedeme.</p>`}
    ${pend.length ? `<div class="confirm">${confirmHtml(pend)}</div>` : ''}
    ${n ? `<button class="btn primary r-main" data-r="start" data-r-focus>Začít plánovat: ${n} ${word(n)}</button>`
        : `<p class="r-meta">Na týden ${fmtDay(R.anchor)} je všechno naplánované.</p><button class="btn primary r-main" data-r="close" data-r-focus>Zavřít</button>`}`;
}
function cardHtml() {
  const it = R.queue[R.i], ch = it.ch, sg = R.sugg, last = parseYmd(ch.lastDone);
  const meta = [FREQ[ch.freq], it.fresh ? 'zatím nikdy' : it.overdue ? `po termínu od ${fmtDay(it.date)}` : '', last ? `naposledy ${fmtDay(last)}` : ''].filter(Boolean).join(', ');
  return `<div class="r-progress"><i style="width:${R.i / R.queue.length * 100}%"></i></div>
    <p class="r-kicker">${R.i + 1} z ${R.queue.length}</p>
    <div class="r-drag" draggable="true" data-chore="${esc(ch.id)}" title="Přetáhni do kalendáře">
      <h2>${esc(ch.name)}</h2>
      <p class="r-meta ${it.overdue ? 'overdue' : ''}">${esc(meta)}</p>
      <small>Návrh je v kalendáři čárkovaně. Posuň ho tažením, nebo přetáhni tuhle kartu kamkoli.</small>
    </div>
    <div class="pick owners" id="r-owners" role="radiogroup" aria-label="Kdo">
      ${Object.entries(OWNERS).map(([k, l]) => `<label><input type="radio" name="r-owner" value="${k}" ${k === sg.owner ? 'checked' : ''}><span class="p-${k}">${l}</span></label>`).join('')}
    </div>
    <div class="pick r-durs" role="radiogroup" aria-label="Jak dlouho">
      ${[...new Set([...DURS, sg.dur])].sort((a, b) => a - b).map(m => `<label><input type="radio" name="r-dur" value="${m}" ${m === sg.dur ? 'checked' : ''}><span>${durLabel(m)}</span></label>`).join('')}
    </div>
    <div class="r-sugg"><b>${fmtDayLong(sg.start)} v ${fmtTime(sg.start)}, ${durLabel(sg.dur)}</b><small>${esc(sg.why)}</small></div>
    <button class="btn primary r-main" data-r="plan" data-r-focus>Naplánovat</button>
    <div class="r-row">
      <button class="pill" data-r="other">Upravit…</button>
      <button class="pill" data-r="done">Už je hotovo</button>
      <button class="pill" data-r="skip">Vynechat tento cyklus</button>
      <button class="pill" data-r="later">Teď ne</button>
    </div>
    ${queueHtml()}`;
}
const durLabel = m => m < 60 ? m + ' min' : (m / 60).toString().replace('.', ',') + ' h';
function queueHtml() {
  const rest = R.queue.slice(R.i + 1);
  if (!rest.length) return '';
  return `<h3 class="r-next">Další na řadě <small>${rest.length}</small></h3>
    <p class="hint">Kteroukoli přetáhni rovnou do kalendáře, nebo na ni klikni.</p>
    <ul class="tags r-queue">${rest.map(x => `<li class="tag ${x.ch.lastOwner ? 'o-' + esc(x.ch.lastOwner) : ''} ${x.overdue ? 'overdue' : ''}" draggable="true" data-chore="${esc(x.ch.id)}" data-r-pick="${esc(x.ch.id)}" tabindex="0">
      <span class="t-body"><span class="t-name">${esc(x.ch.name)}</span><span class="t-meta">${esc(FREQ[x.ch.freq] || '')}</span></span></li>`).join('')}</ul>`;
}
/* redraw the card in place (no slide), e.g. after changing who or how long */
function refreshCard() {
  if (!ritualCardOn()) return;
  const sc = $('.side').scrollTop;
  $('#r-card').innerHTML = cardHtml();
  $('.side').scrollTop = sc;
  renderCal();
}
/* plan straight from a drop in the calendar */
async function ritualDropPlan(chId, start) {
  const cur = R.queue[R.i]?.ch.id === chId;
  const ch = choreById(chId);
  const owner = cur ? R.sugg.owner : suggestOwner(ch, R.anchor);
  const dur = cur ? R.sugg.dur : (Number(ch.lastDuration) || 30);
  try {
    const a = await createAssignment(ch, owner, start, dur, true);
    R.tally.planned++;
    toast(`Naplánováno: ${ch.name}, ${fmtDayLong(start)} v ${fmtTime(start)}`, '', { label: 'Vrátit', fn: () => removeAssignment(a).catch(e => handleErr(e, 'Vrácení se nepovedlo')) });
    if (cur) ritualNext();
    else { R.queue = R.queue.filter(x => x.ch.id !== chId); refreshCard(); }
  } catch (e) { handleErr(e, 'Zápis do kalendáře selhal'); }
}
function endHtml() {
  const t = R.tally;
  return `<h2>Týden je naplánovaný</h2>
    <p class="r-meta">Naplánováno ${t.planned}, hotovo ${t.done}, vynecháno ${t.skipped}${R.queue.length - t.planned - t.done - t.skipped > 0 ? `, na později ${R.queue.length - t.planned - t.done - t.skipped}` : ''}.</p>
    <button class="btn primary r-main" data-r="close" data-r-focus>Zobrazit týden</button>`;
}
function showRitual() {
  if (R.step === 'review') { swapCard(reviewHtml()); return; }
  if (R.i >= R.queue.length) { R.step = 'end'; swapCard(endHtml(), bigConfetti); renderCal(); return; }
  const ch = R.queue[R.i].ch;
  R.sugg = suggestSlot(ch, R.anchor, R.owner || suggestOwner(ch, R.anchor));
  R.owner = null;
  swapCard(cardHtml());
  renderCal(); scrollToPreview();
}
function scrollToPreview() {
  const pv = $('#cal .ev.preview');
  if (pv?.scrollIntoView) pv.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
}
const ritualCardOn = () => R.open && R.step === 'cards' && R.sugg && R.i < R.queue.length;
function ritualNext() { R.i++; showRitual(); }
$('#ritual').addEventListener('click', async e => {
  const pick = e.target.closest('[data-r-pick]');
  if (pick && ritualCardOn()) {
    const j = R.queue.findIndex(x => x.ch.id === pick.dataset.rPick);
    if (j > R.i) { const [x] = R.queue.splice(j, 1); R.queue.splice(R.i, 0, x); showRitual(); }
    return;
  }
  const b = e.target.closest('[data-r]');
  if (!b) {
    // ticks/no inside the review's "Udělali jste to?"
    const done = e.target.closest('[data-assign-done]'), no = e.target.closest('[data-confirm-no]');
    const a = S.assignments.find(x => x.id === (done?.dataset.assignDone || no?.dataset.confirmNo));
    if (!a) return;
    if (done) { tickAssignment(a, done); setTimeout(() => R.step === 'review' && swapCard(reviewHtml()), 650); }
    else { await removeAssignment(a, 'missed').catch(err => handleErr(err, 'Úprava kalendáře selhala')); R.queue = ritualQueue(R.anchor); swapCard(reviewHtml()); }
    return;
  }
  const act = b.dataset.r, it = R.queue[R.i];
  if (act === 'close') { closeRitual(); return; }
  if (act === 'start') { R.step = 'cards'; R.queue = ritualQueue(R.anchor); R.i = 0; showRitual(); return; }
  if (act === 'later') { ritualNext(); return; }
  if (act === 'done') { markDoneNow(it.ch, null, true); celebrate(b); R.tally.done++; ritualNext(); return; }
  if (act === 'skip') { skipChore(it.ch, null, true); R.tally.skipped++; ritualNext(); return; }
  if (act === 'other') {
    openPlan({ choreId: it.ch.id, start: R.sugg.start, owner: R.sugg.owner, dur: R.sugg.dur, onSaved: () => { R.tally.planned++; ritualNext(); } });
    return;
  }
  if (act === 'plan') {
    b.disabled = true;
    try {
      await createAssignment(it.ch, R.sugg.owner, R.sugg.start, R.sugg.dur, true);
      celebrate(b); R.tally.planned++; ritualNext();
    } catch (err) { handleErr(err, 'Zápis do kalendáře selhal'); b.disabled = false; }
  }
});
$('#ritual').addEventListener('change', e => {
  if (!ritualCardOn()) return;
  if (e.target.name === 'r-owner') {
    if (R.sugg.manual) {
      R.sugg.owner = e.target.value;
      R.sugg.why = busyFor(R.sugg.owner, +R.sugg.start, +R.sugg.start + R.sugg.dur * 60000).length ? 'pozor, v tu dobu je v kalendáři jiná událost' : 'posunuto ručně';
    } else R.sugg = suggestSlot(R.queue[R.i].ch, R.anchor, e.target.value, R.sugg.dur);
    refreshCard(); scrollToPreview();
  } else if (e.target.name === 'r-dur') {
    R.sugg.dur = Number(e.target.value);
    const clash = busyFor(R.sugg.owner, +R.sugg.start, +R.sugg.start + R.sugg.dur * 60000).length;
    R.sugg.why = clash ? 'pozor, teď to koliduje s jinou událostí' : R.sugg.why;
    refreshCard();
  }
});
document.addEventListener('keydown', e => {
  if (!R.open || $('#plan-dlg').open) return;
  if (e.key === 'Escape') { e.preventDefault(); closeRitual(); }
});
$('#r-close').onclick = closeRitual;
$('#ritual-btn').onclick = openRitual;
const ritualDue = () => { const wd = (new Date().getDay() + 6) % 7; return wd >= 5 && store('get', 'hp_ritual') !== ymd(defaultAnchor()); };

/* ---------- Mobile bottom tabs: Plán / Todo / Nákup / Recepty ---------- */
function setMobTab(tab) {
  S.mobTab = tab;
  $('#app').dataset.mobtab = tab;
  document.querySelectorAll('#mobtabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mobtab === tab)));
  document.querySelectorAll('#section-nav button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.section === tab)));
  if (tab === 'todo') renderTodo();
  if (tab === 'recipes') renderRecipes();
}
$('#mobtabs').addEventListener('click', e => { const b = e.target.closest('[data-mobtab]'); if (b) setMobTab(b.dataset.mobtab); });
$('#section-nav').addEventListener('click', e => { const b = e.target.closest('[data-section]'); if (b) setMobTab(b.dataset.section); });
setMobTab('plan');

/* ---------- Resizable sidebar (drag the splitter between the side panel and the calendar) ---------- */
(function initSplitter() {
  const sp = $('#side-splitter');
  const MIN = 260, MAX = 560;
  const apply = w => document.documentElement.style.setProperty('--side-w', w + 'px');
  const saved = Number(store('get', 'hp_side_w'));
  if (saved >= MIN && saved <= MAX) apply(saved);
  let dragging = false, startX = 0, startW = 0;
  const widthNow = () => $('.side').getBoundingClientRect().width;
  sp.addEventListener('pointerdown', e => {
    dragging = true; startX = e.clientX; startW = widthNow();
    sp.classList.add('dragging');
    sp.setPointerCapture(e.pointerId);
    document.body.style.userSelect = 'none';
  });
  sp.addEventListener('pointermove', e => {
    if (!dragging) return;
    apply(Math.min(MAX, Math.max(MIN, startW + (e.clientX - startX))));
  });
  const stop = () => {
    if (!dragging) return;
    dragging = false;
    sp.classList.remove('dragging');
    document.body.style.userSelect = '';
    store('set', 'hp_side_w', Math.round(widthNow()));
  };
  sp.addEventListener('pointerup', stop);
  sp.addEventListener('pointercancel', stop);
  sp.addEventListener('dblclick', () => { apply(320); store('set', 'hp_side_w', 320); });
  sp.addEventListener('keydown', e => {
    const step = 20;
    if (e.key === 'ArrowLeft') { apply(Math.max(MIN, widthNow() - step)); store('set', 'hp_side_w', Math.round(widthNow())); }
    else if (e.key === 'ArrowRight') { apply(Math.min(MAX, widthNow() + step)); store('set', 'hp_side_w', Math.round(widthNow())); }
  });
})();

/* ---------- Setup screens ---------- */
function showOnly(id) { ['#screen-signin', '#screen-setup', '#app'].forEach(s => ($(s).hidden = s !== id)); }
function showSignin() { showOnly('#screen-signin'); }

/* A link/ID pasted in by hand: full spreadsheets scope means normal Google Sheets
   sharing (owner shared it as editor) is enough to open it this way — no Picker needed. */
function extractSheetId(input) {
  const s = (input || '').trim();
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  return null;
}
function showSheetSetup(errMsg) {
  showOnly('#screen-setup');
  $('#setup-card').innerHTML = `<h1>Kde budou data</h1>
    <p>Aplikace si seznam prací a historii ukládá do tabulky na Google Disku. Můžeš ji kdykoli otevřít a ručně opravit.</p>
    ${errMsg ? `<p class="warn">${esc(errMsg)}</p>` : ''}
    <button class="btn primary" id="setup-create">Vytvořit tabulku s vašimi 34 pracemi</button>
    <p class="fine">Tabulku už máte založenou – třeba ji s tebou někdo nasdílel jako editorem? Vlož její odkaz nebo ID.</p>
    <form id="setup-link-form" class="row-inline" autocomplete="off">
      <input type="text" id="setup-link" placeholder="https://docs.google.com/spreadsheets/d/…" aria-label="Odkaz na tabulku">
      <button class="btn" type="submit">Připojit</button>
    </form>`;
  $('#setup-create').onclick = async () => {
    $('#setup-create').disabled = true; $('#setup-create').textContent = 'Vytvářím…';
    try {
      S.sheetId = await createSheet();
      S.chores = seedChores(); S.assignments = []; S.log = []; S.groceries = []; S.config = {};
      await doSave();
      store('set', 'hp_sheet', S.sheetId);
      boot();
    } catch (e) { handleErr(e, 'Vytvoření tabulky selhalo'); $('#setup-create').disabled = false; $('#setup-create').textContent = 'Vytvořit tabulku s vašimi 34 pracemi'; }
  };
  $('#setup-link-form').onsubmit = e => {
    e.preventDefault();
    const id = extractSheetId($('#setup-link').value);
    if (!id) { toast('To nevypadá jako odkaz na tabulku ani ID.', 'err'); return; }
    S.sheetId = id; store('set', 'hp_sheet', S.sheetId); boot();
  };
}

async function showCalSetup() {
  await loadCalendarList();
  showOnly('#screen-setup');
  $('#setup-card').innerHTML = `<h1>Čí je který kalendář</h1>
    <p>Práce se zapíše do kalendáře toho, kdo ji dělá. Společné práce jdou do společného kalendáře.</p>
    ${calSelectsHtml('cs')}
    <button class="btn primary" id="cs-save">Pokračovat</button>`;
  $('#cs-save').onclick = async () => {
    const v = readCalSelects('cs');
    if (!v) { toast('Vyber kalendář pro všechny tři role.', 'err'); return; }
    for (const k in v) S.config['cal_' + k] = v[k];
    $('#cs-save').disabled = true;
    try { await doSave(); boot(); } catch (e) { handleErr(e, 'Uložení selhalo'); $('#cs-save').disabled = false; }
  };
}

/* ---------- Boot ---------- */
async function boot() {
  if (!S.sheetId) { showSheetSetup(); return; }
  showOnly('#app');
  $('#cal').innerHTML = '<div class="loading">Načítám kalendáře…</div>';
  try {
    await ensureTabs();
    await loadSheet();
  } catch (e) {
    if (e instanceof AuthError) { showSignin(); return; }
    if (e.status === 404 || e.status === 403) { store('del', 'hp_sheet'); S.sheetId = null; showSheetSetup('Uloženou tabulku se nepodařilo otevřít. Vytvoř novou, nebo vlož odkaz na existující.'); return; }
    handleErr(e, 'Načtení dat selhalo'); return;
  }
  if (!S.config.cal_martin || !S.config.cal_betka || !S.config.cal_both) {
    try { await showCalSetup(); } catch (e) { handleErr(e, 'Načtení kalendářů selhalo'); }
    return;
  }
  S.booted = true;
  S.anchor = S.anchor || defaultAnchor();
  try {
    syncState('Načítám…');
    await syncFromCalendar();
    await loadView();
    render(); syncState('Aktuální');
    if (ritualDue() && (ritualQueue(defaultAnchor()).length || awaitingConfirm().length)) openRitual();
  } catch (e) { render(); handleErr(e, 'Načtení kalendáře selhalo'); }
}

$('#signin-btn').onclick = signIn;
$('#reauth-btn').onclick = signIn;
initAuth();
if (restoreToken()) boot(); else showSignin();
