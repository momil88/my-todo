// One-off import of a pasted list into the app, used by the "Import a list" workflow.
// IMPORT_TEXT: the list (same format as the app's "Paste a list" box). IMPORT_PRI: urgent|general|longterm.
// Imports into the only signed-in account; refuses if there are none or several.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { parseList } from '../src/parse.js';

if (process.env.FIRESTORE_EMULATOR_HOST) initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-todo' });
else initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });

const pri = ['urgent', 'general', 'longterm'].includes(process.env.IMPORT_PRI) ? process.env.IMPORT_PRI : 'general';
const { tasks, skipped } = parseList(process.env.IMPORT_TEXT || '');
if (!tasks.length) { console.log('Nothing to import.'); process.exit(1); }

const { users } = await getAuth().listUsers(10);
if (users.length !== 1) { console.log(`Expected exactly one account, found ${users.length}. Sign in to the app first.`); process.exit(1); }
const uid = users[0].uid;

const db = getFirestore();
const col = db.collection('users').doc(uid).collection('tasks');
const existing = new Set((await col.get()).docs.map(d => d.data().text));
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const batch = db.batch();
const base = Date.now();
let added = 0, dup = 0;
tasks.forEach((t, i) => {
  if (existing.has(t.text)) { dup++; return; }
  batch.set(col.doc(id() + i), {
    text: t.text, pri, done: false, created: base + tasks.length - i, doneAt: 0,
    subs: t.subs.map((s, j) => ({ id: id() + i + 's' + j, text: s, done: false })),
  });
  added++;
});
await batch.commit();
console.log(`Imported ${added} tasks as ${pri}` + (dup ? `, ${dup} already there` : '') + (skipped ? `, ${skipped} ticked skipped` : '') + '.');
