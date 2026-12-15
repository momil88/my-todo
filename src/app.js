import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInWithCredential, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } from 'firebase/auth';
import { initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, getDoc, writeBatch } from 'firebase/firestore';
import { getMessaging, getToken, deleteToken, isSupported, onMessage } from 'firebase/messaging';
import { firebaseConfig, vapidKey } from './config.js';
import { parseList } from './parse.js';

const $ = id => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// Local testing only: talk to the Firebase emulators instead of the real project.
if (location.hostname === 'localhost' && new URLSearchParams(location.search).has('emulators')) {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, 'localhost', 8080);
  window.__testSignIn = (sub, email) => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub, email, email_verified: true })));
}

const DEFAULT_TIMES = ['09:00', '13:00', '18:00'];
let uid = null, items = [], unsub = null;
const PRIS = [['urgent', 'Urgent'], ['general', 'General'], ['longterm', 'Long-term']];
const LABEL = Object.fromEntries(PRIS);
// Older items used "now" / "later".
const normPri = p => p === 'now' ? 'urgent' : p === 'later' ? 'general' : LABEL[p] ? p : 'general';
let pri = normPri(localStorage.getItem('todo-pri') || 'urgent');
let undoFn = null, toastTimer = null, addingSubFor = null, ideas = [], unsubIdeas = null, ideaQuery = '';

const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const tasksCol = () => collection(db, 'users', uid, 'tasks');
const ideasCol = () => collection(db, 'users', uid, 'ideas');
const status = t => { $('status').textContent = t; };
// List position: dragged tasks keep an "order" number; others sort newest first.
const ord = i => typeof i.order === 'number' ? i.order : -(i.created || 0);
let drag = null;

// ---------- rendering ----------
function setPri(p){
  pri = normPri(p); localStorage.setItem('todo-pri', pri);
  document.querySelectorAll('.seg [data-pri]').forEach(b => b.setAttribute('aria-pressed', b.dataset.pri === pri));
}

const grip = what => `<button class="grip" type="button" aria-label="Drag to reorder ${what}" title="Drag to reorder"><span></span></button>`;
function subRow(it, sb){
  return `<li class="sub${it.done ? '' : ' dr'}${sb.done ? ' done' : ''}" data-sid="${esc(sb.id)}">
    ${it.done ? '' : grip('subtask')}
    <button class="tick small" data-a="stick" aria-label="${sb.done ? 'Mark not done' : 'Mark done'}"><span></span></button>
    <div class="txt" data-a="sedit">${esc(sb.text)}</div>
    <button class="sdel" data-a="sdel" aria-label="Delete subtask" title="Delete subtask">✕</button>
  </li>`;
}

function tickHtml(it){
  const subs = it.subs || [];
  const nDone = subs.filter(x => x.done).length;
  return subs.length
    ? `<div class="tick prog" title="Finishes when all its subtasks are ticked" aria-label="${nDone} of ${subs.length} subtasks done"><span>${nDone}/${subs.length}</span></div>`
    : `<button class="tick" data-a="tick" aria-label="${it.done ? 'Mark not done' : 'Mark done'}"><span></span></button>`;
}

function row(it){
  const subs = it.subs || [];
  const sel = it.done ? '' : `<select class="pri" data-a="pri" aria-label="Change priority" title="Change priority"><option value="" selected disabled hidden>Move</option>${PRIS.filter(([k]) => k !== it.pri).map(([k, l]) => `<option value="${k}">To ${l}</option>`).join('')}</select>`;
  const showSubs = subs.length || addingSubFor === it.id;
  return `<li data-id="${esc(it.id)}" class="${it.done ? 'done' : 'dr'}${subs.length ? ' has-subs' : ''}">
    ${it.done ? '' : grip('task')}${tickHtml(it)}
    <div class="txt" data-a="edit">${esc(it.text)}</div>
    <div class="acts">${sel}${it.done ? '' : '<button data-a="addsub" aria-label="Add subtask" title="Add subtask">＋</button><button data-a="rename" aria-label="Rename" title="Rename">✎</button>'}<button data-a="del" aria-label="Delete" title="Delete">✕</button></div>
    ${showSubs ? `<ul class="subs">${subs.map(sb => subRow(it, sb)).join('')}${addingSubFor === it.id ? '<li class="sub adding"><input class="subin" id="subIn" maxlength="500" placeholder="New subtask, then Enter" enterkeyhint="next" autocomplete="off"></li>' : ''}</ul>` : ''}
  </li>`;
}

function render(){
  if (document.querySelector('.txt[contenteditable="true"]')) return;
  // Keep the subtask box (and the phone keyboard) open while typing, and don't redraw mid-drag.
  if (drag || document.activeElement?.id === 'subIn') return;
  const open = items.filter(i => !i.done);
  const byNew = (a, b) => ord(a) - ord(b);
  const empty = { urgent: 'Nothing urgent. Nice.', general: 'Nothing here right now.', longterm: 'No long-term plans yet.' };
  const n = {};
  for (const [k] of PRIS){
    const list = open.filter(i => i.pri === k).sort(byNew);
    n[k] = list.length;
    const sec = $('sec-' + k);
    sec.querySelector('ul').innerHTML = list.length ? list.map(row).join('') : `<li class="empty">${empty[k]}</li>`;
    sec.querySelector('.n').textContent = list.length || '';
  }
  const done = items.filter(i => i.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  $('doneList').innerHTML = done.length ? done.map(row).join('') : '<li class="empty">Ticked items show up here.</li>';
  $('doneN').textContent = done.length || '';
  $('clearDone').hidden = !done.length;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const doneToday = done.filter(i => (i.doneAt || 0) >= today.getTime()).length;
  $('counts').textContent = `${n.urgent} urgent · ${n.general} general · ${n.longterm} long-term` + (doneToday ? ` · ${doneToday} done today` : '');
  if (navigator.setAppBadge){ (n.urgent ? navigator.setAppBadge(n.urgent) : navigator.clearAppBadge()).catch(() => {}); }
}

// ---------- changes (Firestore queues them offline and syncs later) ----------
const find = id => items.find(i => i.id === id);
const cleanSubs = subs => (Array.isArray(subs) ? subs : []).slice(0, 100).map(x => ({ id: String(x.id), text: String(x.text).slice(0, 500), done: !!x.done }));
const clean = it => ({ text: it.text, pri: normPri(it.pri), done: !!it.done, created: it.created || Date.now(), doneAt: it.doneAt || 0, subs: cleanSubs(it.subs), ...(typeof it.order === 'number' && isFinite(it.order) ? { order: it.order } : {}) });
// A task with subtasks is done exactly when all of them are.
function withSubs(it, subs){
  const done = subs.length ? subs.every(x => x.done) : !!it.done;
  return { ...it, subs, done, doneAt: done ? (it.done ? it.doneAt : Date.now()) : 0 };
}
const fail = e => { console.error(e); toast('Couldn\'t save that change'); };
const put = it => setDoc(doc(tasksCol(), it.id), clean(it)).catch(fail);
const drop = it => deleteDoc(doc(tasksCol(), it.id)).catch(fail);

function toast(msg, undo){
  $('toastMsg').textContent = msg; undoFn = undo;
  $('undoBtn').hidden = !undo;
  $('toast').classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 5000);
}

// ---------- sign in ----------
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;

$('signIn').addEventListener('click', async () => {
  const provider = new GoogleAuthProvider();
  $('loginErr').textContent = '';
  try {
    if (standalone) await signInWithRedirect(auth, provider);
    else await signInWithPopup(auth, provider);
  } catch (e) {
    if (/popup|operation-not-supported/.test(e.code || '')) return signInWithRedirect(auth, provider);
    $('loginErr').textContent = 'Sign-in didn\'t work: ' + (e.code || e.message);
  }
});
getRedirectResult(auth).catch(e => { $('loginErr').textContent = 'Sign-in didn\'t work: ' + (e.code || e.message); });

$('logout').addEventListener('click', async () => {
  await disablePush().catch(() => {});
  await signOut(auth);
});

onAuthStateChanged(auth, user => {
  if (unsub){ unsub(); unsub = null; }
  if (unsubIdeas){ unsubIdeas(); unsubIdeas = null; }
  if (!user){
    uid = null; items = [];
    $('app').hidden = true; $('login').hidden = false; status('');
    return;
  }
  uid = user.uid;
  $('login').hidden = true; $('app').hidden = false;
  setPri(pri); render(); status('Syncing…');
  unsub = onSnapshot(tasksCol(), { includeMetadataChanges: true }, snap => {
    items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    // Move old Now/Later items to Urgent/General, once.
    const old = items.filter(i => i.pri === 'now' || i.pri === 'later');
    if (old.length && !snap.metadata.fromCache){
      const batch = writeBatch(db);
      old.forEach(i => batch.update(doc(tasksCol(), i.id), { pri: normPri(i.pri) }));
      batch.commit().catch(console.error);
    }
    items.forEach(i => { i.pri = normPri(i.pri); });
    render();
    status(snap.metadata.hasPendingWrites ? (navigator.onLine ? 'Saving…' : 'Offline, will sync later') : snap.metadata.fromCache ? 'Offline' : 'Synced');
  }, e => { console.error(e); status('Can\'t load your list'); });
  unsubIdeas = onSnapshot(ideasCol(), snap => {
    ideas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderIdeas();
  }, e => console.error(e));
  showView(['ideas', 'settings'].includes(localStorage.getItem('todo-view')) ? localStorage.getItem('todo-view') : 'todo');
  loadTimes(); pushState().catch(() => {});
});

// ---------- list events ----------
document.querySelectorAll('.seg [data-pri]').forEach(b => b.addEventListener('click', () => setPri(b.dataset.pri)));

// ---------- paste a list ----------
function updatePasteCount(){
  const { tasks, skipped } = parseList($('pasteText').value);
  const nSub = tasks.reduce((a, t) => a + t.subs.length, 0);
  $('pasteCount').textContent = tasks.length ? `${tasks.length} task${tasks.length === 1 ? '' : 's'}` + (nSub ? ` with ${nSub} subtask${nSub === 1 ? '' : 's'}` : '') + ` as ${LABEL[$('pastePri').value]}` + (skipped ? `, ${skipped} ticked skipped` : '') : '';
}
$('pasteText').addEventListener('input', updatePasteCount);
$('pastePri').addEventListener('change', updatePasteCount);
$('pasteAdd').addEventListener('click', () => {
  if (!uid) return;
  const { tasks, skipped } = parseList($('pasteText').value);
  if (!tasks.length){ toast('Nothing to add'); return; }
  const batch = writeBatch(db);
  const base = Date.now();
  const ppri = $('pastePri').value;
  const added = tasks.map((t, i) => ({ id: newId() + i, text: t.text, pri: ppri, done: false, created: base + tasks.length - i, doneAt: 0,
    subs: t.subs.map((x, j) => ({ id: newId() + i + 's' + j, text: x, done: false })) }));
  added.forEach(it => batch.set(doc(tasksCol(), it.id), clean(it)));
  batch.commit().catch(fail);
  $('pasteText').value = ''; updatePasteCount();
  toast(`Added ${added.length} to ${LABEL[ppri]}` + (skipped ? `, skipped ${skipped} ticked` : ''), () => {
    const b = writeBatch(db); added.forEach(it => b.delete(doc(tasksCol(), it.id))); b.commit().catch(fail);
  });
});
$('addForm').addEventListener('submit', e => {
  e.preventDefault();
  const t = $('newText').value.trim();
  if (!t || !uid) return;
  put({ id: newId(), text: t.slice(0, 500), pri, done: false, created: Date.now(), doneAt: 0 });
  $('newText').value = '';
  $('newText').focus();
});
$('undoBtn').addEventListener('click', () => { if (undoFn) undoFn(); undoFn = null; $('toast').classList.remove('on'); });

function startEdit(el, it, onSave){
  if (el.isContentEditable) return;
  el.contentEditable = 'true'; el.focus();
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const finish = () => {
    el.removeEventListener('blur', finish); el.removeEventListener('keydown', onKey);
    el.contentEditable = 'false';
    const t = el.textContent.trim();
    if (t && t !== it.text){ if (onSave) onSave(t.slice(0, 500)); else put({ ...find(it.id), text: t.slice(0, 500) }); }
    render();
  };
  const onKey = e => { if (e.key === 'Enter'){ e.preventDefault(); el.blur(); } if (e.key === 'Escape'){ el.textContent = it.text; el.blur(); } };
  el.addEventListener('blur', finish); el.addEventListener('keydown', onKey);
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const li = b.closest('li[data-id]'); if (!li) return;
  const it = find(li.dataset.id); if (!it) return;
  const prev = { ...it, subs: (it.subs || []).map(x => ({ ...x })) };
  const sid = b.closest('[data-sid]')?.dataset.sid;
  const subs = (it.subs || []).map(x => ({ ...x }));
  const sb = subs.find(x => x.id === sid);
  switch (b.dataset.a){
    case 'stick': {
      if (!sb) return;
      sb.done = !sb.done;
      const next = withSubs(it, subs);
      put(next);
      if (next.done && !it.done) toast('All done: ' + it.text.slice(0, 40), () => put(prev));
      return;
    }
    case 'sedit':
      if (sb && !it.done) startEdit(b, sb, t => put(withSubs(it, (find(it.id).subs || []).map(x => x.id === sid ? { ...x, text: t } : x))));
      return;
    case 'sdel':
      if (!sb) return;
      put(withSubs(it, subs.filter(x => x.id !== sid)));
      toast('Subtask deleted', () => put(prev));
      return;
    case 'addsub':
      if (document.activeElement?.id === 'subIn') document.activeElement.blur();
      addingSubFor = it.id; render();
      setTimeout(() => $('subIn') && $('subIn').focus(), 0);
      return;
    case 'tick':
      put({ ...it, done: !it.done, doneAt: it.done ? 0 : Date.now() });
      if (!it.done) toast('Done: ' + it.text.slice(0, 40), () => put(prev));
      break;
    case 'rename':
      startEdit(li.querySelector('.txt'), it);
      break;
    case 'del':
      drop(it); toast('Deleted', () => put(prev));
      break;
    case 'edit':
      if (!it.done) startEdit(b, it);
  }
});

function addSub(id, text){
  const it = find(id); if (!it) return null;
  const sb = { id: newId(), text: text.slice(0, 500), done: false };
  const next = withSubs(it, [...(it.subs || []), sb]);
  put(next);
  return { next, sb };
}
document.addEventListener('keydown', e => {
  if (e.target.id !== 'subIn') return;
  if (e.key === 'Escape'){ e.target.value = ''; addingSubFor = null; e.target.blur(); render(); return; }
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const inp = e.target, t = inp.value.trim();
  const li = inp.closest('li[data-id]');
  if (!t){ addingSubFor = null; inp.blur(); render(); return; }
  const r = addSub(li.dataset.id, t); if (!r) return;
  // Add the row in place, so the same box stays focused and ready for the next subtask.
  inp.value = '';
  inp.closest('li.adding').insertAdjacentHTML('beforebegin', subRow(r.next, r.sb));
  li.classList.add('has-subs');
  li.querySelector(':scope > .tick').outerHTML = tickHtml(r.next);
  inp.focus();
});
document.addEventListener('focusout', e => {
  if (e.target.id !== 'subIn') return;
  const inp = e.target, id = inp.closest('li[data-id]')?.dataset.id, t = inp.value.trim();
  setTimeout(() => {
    if (document.activeElement === inp) return;
    if (t && id) addSub(id, t);   // tapped away with text still in the box: keep it
    if (addingSubFor === id) addingSubFor = null;
    render();
  }, 150);
});

document.addEventListener('change', e => {
  const sel = e.target.closest('select[data-a="pri"]'); if (!sel) return;
  const it = find(sel.closest('li[data-id]').dataset.id); if (!it) return;
  const prev = { ...it };
  put({ ...it, pri: sel.value });
  toast('Moved to ' + LABEL[sel.value], () => put(prev));
});

$('clearDone').addEventListener('click', () => {
  const gone = items.filter(i => i.done);
  const batch = writeBatch(db);
  gone.forEach(g => batch.delete(doc(tasksCol(), g.id)));
  batch.commit().catch(fail);
  toast(`Cleared ${gone.length} done`, () => gone.forEach(put));
});

// ---------- drag to reorder (tasks within their list, subtasks within their task) ----------
const dragRows = ul => [...ul.children].filter(x => x.classList.contains('dr'));
function placeRow(li, y){
  const ul = li.parentElement;
  const others = dragRows(ul).filter(x => x !== li);
  const before = others.find(x => { const r = x.getBoundingClientRect(); return y < r.top + r.height / 2; });
  const target = before || ul.querySelector(':scope > li.adding');
  if (target){ if (li.nextElementSibling !== target) ul.insertBefore(li, target); }
  else if (ul.lastElementChild !== li) ul.appendChild(li);
}
function saveOrder(li){
  const rows = dragRows(li.parentElement);
  if (li.classList.contains('sub')){
    const it = find(li.closest('li[data-id]').dataset.id); if (!it) return;
    const byId = Object.fromEntries((it.subs || []).map(x => [x.id, x]));
    const subs = rows.map(r => byId[r.dataset.sid]).filter(Boolean);
    if (subs.length !== (it.subs || []).length || subs.every((x, i) => x === it.subs[i])) return;
    put(withSubs(it, subs.map(x => ({ ...x }))));
    return;
  }
  const list = rows.map(r => find(r.dataset.id)).filter(Boolean);
  const k = list.findIndex(x => x.id === li.dataset.id); if (k < 0) return;
  const me = list[k], prev = list[k - 1], next = list[k + 1];
  if ((!prev || ord(prev) < ord(me)) && (!next || ord(me) < ord(next))) return; // didn't move
  let o = prev && next ? (ord(prev) + ord(next)) / 2 : prev ? ord(prev) + 1 : next ? ord(next) - 1 : 0;
  if (prev && next && !(ord(prev) < o && o < ord(next))){
    // Ran out of room between two neighbours: renumber the whole list.
    const batch = writeBatch(db);
    list.forEach((x, i) => { x.order = i; batch.update(doc(tasksCol(), x.id), { order: i }); });
    batch.commit().catch(fail);
    return;
  }
  me.order = o;
  put(me);
}
let scrollTimer = null;
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('.grip');
  if (!g || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  const li = g.closest('li');
  drag = { li, g, pid: e.pointerId, y: e.clientY };
  try { g.setPointerCapture(e.pointerId); } catch {}
  li.classList.add('dragging'); document.body.classList.add('dragging');
  if (navigator.vibrate) navigator.vibrate(10);
  // Scroll the page when dragging near the top or bottom edge.
  scrollTimer = setInterval(() => {
    if (!drag) return;
    const edge = 70, h = innerHeight;
    const d = drag.y < edge ? -(edge - drag.y) / 4 : drag.y > h - edge ? (drag.y - (h - edge)) / 4 : 0;
    if (d){ scrollBy(0, d); placeRow(drag.li, drag.y); }
  }, 16);
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pid) return;
  e.preventDefault();
  drag.y = e.clientY;
  placeRow(drag.li, e.clientY);
}, { passive: false });
function endDrag(e){
  if (!drag || e.pointerId !== drag.pid) return;
  const { li } = drag;
  clearInterval(scrollTimer);
  li.classList.remove('dragging'); document.body.classList.remove('dragging');
  drag = null;
  saveOrder(li);
  render();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
// Keyboard: focus the handle and use the arrow keys.
document.addEventListener('keydown', e => {
  const g = e.target.closest?.('.grip');
  if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const li = g.closest('li'), rows = dragRows(li.parentElement), k = rows.indexOf(li);
  const other = rows[k + (e.key === 'ArrowUp' ? -1 : 1)]; if (!other) return;
  if (e.key === 'ArrowUp') other.before(li); else other.after(li);
  g.focus();
  saveOrder(li);
});

// ---------- tabs ----------
function showView(v){
  for (const k of ['todo', 'ideas', 'settings']){
    $('view-' + k).hidden = k !== v;
    $('tab-' + k).setAttribute('aria-selected', k === v);
  }
  localStorage.setItem('todo-view', v);
}
document.querySelectorAll('.tabs [data-view]').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));

// ---------- ideas ----------
const fmtDate = ms => {
  const d = new Date(ms), now = new Date();
  const opts = d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' };
  return d.toDateString() === now.toDateString() ? 'Today ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], opts);
};
const putIdea = it => setDoc(doc(ideasCol(), it.id), { text: String(it.text).slice(0, 5000), created: it.created || Date.now(), updated: Date.now() }).catch(fail);
function renderIdeas(){
  if (document.querySelector('.itext[contenteditable="true"]')) return;
  const q = ideaQuery.toLowerCase();
  const list = ideas.filter(i => !q || i.text.toLowerCase().includes(q)).sort((a, b) => (b.created || 0) - (a.created || 0));
  $('ideaList').innerHTML = list.length ? list.map(i => `<li data-iid="${esc(i.id)}">
      <div class="itext" data-i="edit">${esc(i.text)}</div>
      <div class="imeta"><span>${esc(fmtDate(i.created || 0))}</span><span class="acts">
        <button data-i="task" title="Add as a General task">→ Task</button><button data-i="edit" aria-label="Edit idea" title="Edit">✎</button><button data-i="del" aria-label="Delete idea" title="Delete">✕</button></span></div>
    </li>`).join('') : `<li class="empty soft">${q ? 'No ideas match.' : 'No ideas yet. Jot one down above.'}</li>`;
}
$('ideaForm').addEventListener('submit', e => {
  e.preventDefault();
  const t = $('ideaText').value.trim();
  if (!t || !uid) return;
  putIdea({ id: newId(), text: t, created: Date.now() });
  $('ideaText').value = '';
  if (ideaQuery){ ideaQuery = ''; $('ideaSearch').value = ''; }
});
$('ideaText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('ideaForm').requestSubmit(); });
$('ideaSearch').addEventListener('input', e => { ideaQuery = e.target.value.trim(); renderIdeas(); });
$('ideaList').addEventListener('click', e => {
  const b = e.target.closest('[data-i]'); if (!b) return;
  const li = b.closest('[data-iid]'); const it = ideas.find(i => i.id === li?.dataset.iid); if (!it) return;
  if (b.dataset.i === 'edit'){
    const el = li.querySelector('.itext');
    if (el.isContentEditable) return;
    el.contentEditable = 'true'; el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    el.addEventListener('blur', () => {
      el.contentEditable = 'false';
      const t = el.innerText.trim();
      if (t && t !== it.text) putIdea({ ...it, text: t }); else renderIdeas();
    }, { once: true });
  } else if (b.dataset.i === 'del'){
    deleteDoc(doc(ideasCol(), it.id)).catch(fail);
    toast('Idea deleted', () => putIdea(it));
  } else if (b.dataset.i === 'task'){
    const first = it.text.split('\n')[0].slice(0, 500);
    const id = newId();
    put({ id, text: first, pri: 'general', done: false, created: Date.now(), doneAt: 0, subs: [] });
    toast('Added to General', () => drop({ id }));
  }
});

// ---------- reminder times ----------
let times = [];
function renderTimes(){
  $('times').innerHTML = times.map((t, i) => `<label><input type="time" value="${esc(t)}" data-i="${i}" aria-label="Reminder ${i + 1}"><button type="button" data-rm="${i}" aria-label="Remove">✕</button></label>`).join('')
    || '<span class="soft">No reminder times set.</span>';
}
$('times').addEventListener('input', e => { if (e.target.dataset.i != null) times[+e.target.dataset.i] = e.target.value; });
$('times').addEventListener('click', e => { if (e.target.dataset.rm != null){ times.splice(+e.target.dataset.rm, 1); renderTimes(); } });
$('addTime').addEventListener('click', () => { if (times.length < 6){ times.push('12:00'); renderTimes(); } });
$('saveTimes').addEventListener('click', async () => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  times = [...new Set(times.filter(t => /^\d\d:\d\d$/.test(t)))].sort();
  renderTimes();
  try {
    await setDoc(doc(db, 'users', uid), { times, tz }, { merge: true });
    $('timesMsg').textContent = 'Saved. Times are in ' + tz.replace(/_/g, ' ') + '.';
  } catch (e) { console.error(e); $('timesMsg').textContent = 'Couldn\'t save. Check your connection.'; }
});
async function loadTimes(){
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists() && Array.isArray(snap.data().times)) times = snap.data().times;
    else {
      times = [...DEFAULT_TIMES];
      await setDoc(doc(db, 'users', uid), { times, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, { merge: true });
    }
  } catch (e) { console.error(e); times = [...DEFAULT_TIMES]; }
  renderTimes();
}

// ---------- push notifications ----------
let swReg = null;
const swReady = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('/sw.js').then(r => (swReg = r)).catch(e => { console.error(e); return null; })
  : Promise.resolve(null);

async function pushState(){
  const st = $('pushState');
  $('iosHint').hidden = !(isIOS && !standalone);
  const supported = await isSupported().catch(() => false);
  if (!supported || !('Notification' in window) || !(await swReady)){
    st.textContent = isIOS && !standalone ? 'Add this app to your Home Screen first (see below).' : 'This browser can\'t show reminders.';
    $('enablePush').disabled = true; $('testPush').disabled = true; return;
  }
  if (Notification.permission === 'denied'){
    st.textContent = 'Notifications are blocked for this app. Allow them in your phone or browser settings, then come back.';
    $('enablePush').disabled = true; return;
  }
  const on = !!localStorage.getItem('todo-fcm-token') && Notification.permission === 'granted';
  st.textContent = on ? 'Reminders are on for this device.' : 'Reminders are off for this device.';
  $('enablePush').textContent = on ? 'Turn off reminders on this device' : 'Turn on reminders on this device';
  $('enablePush').dataset.on = on ? '1' : '';
  $('enablePush').disabled = false; $('testPush').disabled = false;
}

// While the app is open, Firebase hands reminders to the page instead of the worker.
swReady.then(async reg => {
  if (!reg || !(await isSupported().catch(() => false))) return;
  onMessage(getMessaging(app), p => {
    const d = p.data || {};
    reg.showNotification(d.title || 'Check your to-do list', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'todo-reminder', renotify: true, data: { url: '/' } });
  });
});

async function enablePush(){
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return;
  const token = await getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration: await swReady });
  await setDoc(doc(db, 'users', uid, 'tokens', token), { created: Date.now(), device: navigator.userAgent.slice(0, 200) });
  localStorage.setItem('todo-fcm-token', token);
  toast('Reminders are on');
}
async function disablePush(){
  const token = localStorage.getItem('todo-fcm-token');
  if (!token) return;
  localStorage.removeItem('todo-fcm-token');
  if (uid) await deleteDoc(doc(db, 'users', uid, 'tokens', token)).catch(() => {});
  await deleteToken(getMessaging(app)).catch(() => {});
}

$('enablePush').addEventListener('click', async () => {
  const btn = $('enablePush'); btn.disabled = true;
  try { if (btn.dataset.on) await disablePush(); else await enablePush(); }
  catch (e) { console.error(e); $('pushState').textContent = 'Something went wrong: ' + (e.code || e.message); btn.disabled = false; return; }
  await pushState().catch(() => {});
});

$('testPush').addEventListener('click', async () => {
  const reg = await swReady;
  if (!reg || Notification.permission !== 'granted'){ toast('Turn on reminders first'); return; }
  const now = items.filter(i => !i.done && i.pri === 'urgent');
  reg.showNotification(now.length ? `${now.length} urgent thing${now.length === 1 ? '' : 's'} to do` : 'Nothing urgent right now', {
    body: now.slice(0, 3).map(i => '• ' + i.text).join('\n') || 'This is what your daily reminders look like.',
    icon: '/icon-192.png', tag: 'todo-reminder',
  });
});
