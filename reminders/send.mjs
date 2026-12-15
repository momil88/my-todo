// Sends the daily to-do reminders. Run by GitHub Actions every 30 minutes.
// Needs FIREBASE_SERVICE_ACCOUNT (the service account JSON) in the environment.
// Set FORCE=1 to send a reminder to every device right now (a test).
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const WINDOW_MIN = 90;   // GitHub's timer can run late; send if we're within 90 minutes after a time
const DEFAULT_TIMES = ['09:00', '13:00', '18:00'];
const DEFAULT_TZ = 'America/New_York';

export function localParts(tz, date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

// Which reminder times are due now and haven't been sent today. Only the latest one
// is sent if several are due at once (e.g. after a long delay), so you get one nudge.
export function dueTimes(times, tz, sent, date = new Date()) {
  const { day, minutes } = localParts(tz, date);
  const due = times.filter(t => {
    const [h, m] = t.split(':').map(Number);
    const at = h * 60 + m;
    return minutes >= at && minutes - at < WINDOW_MIN && sent[t] !== day;
  });
  return { day, due };
}

// Same order as the app's list: dragged tasks have an "order" number, others go newest first.
const ord = t => typeof t.order === 'number' ? t.order : -(t.created || 0);

export function buildMessage(tasks) {
  const open = tasks.filter(t => !t.done);
  const now = open.filter(t => t.pri === 'urgent' || t.pri === 'now').sort((a, b) => ord(a) - ord(b));
  const later = open.length - now.length;
  if (now.length) {
    return {
      title: `${now.length} urgent thing${now.length === 1 ? '' : 's'} to do`,
      body: now.slice(0, 3).map(t => '• ' + t.text).join('\n') + (now.length > 3 ? `\n+ ${now.length - 3} more` : ''),
    };
  }
  return {
    title: 'Nothing urgent right now',
    body: later ? `${later} other thing${later === 1 ? '' : 's'} on your list. Take a look?` : 'Your list is empty. Anything to add?',
  };
}

async function main() {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-todo' });   // local testing
  } else {
    const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
    if (!sa.project_id) throw new Error('FIREBASE_SERVICE_ACCOUNT secret is missing or not valid JSON');
    initializeApp({ credential: cert(sa) });
  }
  const db = getFirestore();
  const fcm = getMessaging();
  const force = process.env.FORCE === '1' || process.env.FORCE === 'true';

  const users = await db.collection('users').get();
  for (const u of users.docs) {
    const data = u.data();
    const times = Array.isArray(data.times) ? data.times : DEFAULT_TIMES;
    const tz = data.tz || DEFAULT_TZ;
    const sent = { ...(data.sent || {}) };
    const { day, due } = dueTimes(times, tz, sent);
    if (!force && !due.length) continue;

    const tokensSnap = await u.ref.collection('tokens').get();
    const tokens = tokensSnap.docs.map(d => d.id);
    for (const t of due) sent[t] = day;
    await u.ref.set({ sent }, { merge: true });   // mark first so a slow run never double-sends
    if (!tokens.length) { console.log(`due ${due.join(',')} but no devices`); continue; }

    const tasks = (await u.ref.collection('tasks').get()).docs.map(d => d.data());
    const msg = buildMessage(tasks);
    if (force) msg.title = 'Test: ' + msg.title;
    let res;
    try { res = await fcm.sendEachForMulticast({
      tokens,
      webpush: {
        data: { title: msg.title, body: msg.body },
        headers: { Urgency: 'high', TTL: '3600' },
      },
    }); } catch (e) { console.log(`sending failed: ${e.message}`); continue; }
    // Forget devices that uninstalled the app or turned notifications off.
    const stale = [];
    res.responses.forEach((r, i) => {
      const code = r.error && r.error.code;
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') stale.push(tokens[i]);
      else if (r.error) console.log('send error', code, r.error.message);
    });
    await Promise.all(stale.map(t => u.ref.collection('tokens').doc(t).delete()));
    console.log(`sent a reminder to ${res.successCount}/${tokens.length} devices${stale.length ? `, removed ${stale.length} old` : ''}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => { console.error(e); process.exit(1); });
}
