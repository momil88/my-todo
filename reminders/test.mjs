import assert from 'node:assert/strict';
import { dueTimes, buildMessage, localParts } from './send.mjs';
const tz = 'America/New_York';
const at = s => new Date(s);
// 9:10 AM New York in winter (UTC-5) = 14:10 UTC
let r = dueTimes(['09:00', '13:00', '18:00'], tz, {}, at('2026-12-09T14:10:00Z'));
assert.deepEqual(r.due, ['09:00']); assert.equal(r.day, '2026-12-09');
// already sent today -> nothing
assert.deepEqual(dueTimes(['09:00'], tz, { '09:00': '2026-12-09' }, at('2026-12-09T14:40:00Z')).due, []);
// sent yesterday -> due again
assert.deepEqual(dueTimes(['09:00'], tz, { '09:00': '2026-12-08' }, at('2026-12-09T14:40:00Z')).due, ['09:00']);
// before the time / too late
assert.deepEqual(dueTimes(['09:00'], tz, {}, at('2026-12-09T13:50:00Z')).due, []);
assert.deepEqual(dueTimes(['09:00'], tz, {}, at('2026-12-09T15:31:00Z')).due, []);
// summer time (UTC-4): 9:05 AM NY = 13:05 UTC
assert.deepEqual(dueTimes(['09:00'], tz, {}, at('2026-07-01T13:05:00Z')).due, ['09:00']);
assert.equal(localParts(tz, at('2026-12-10T04:30:00Z')).day, '2026-12-09');
// messages
assert.equal(buildMessage([{ text: 'A', pri: 'now', created: 1 }, { text: 'B', pri: 'later' }, { text: 'C', pri: 'now', done: true }]).title, '1 urgent thing to do');
assert.match(buildMessage([{ text: 'B', pri: 'later' }]).body, /1 other thing/);
assert.match(buildMessage(['a','b','c','d','e'].map((t, i) => ({ text: t, pri: 'now', created: i }))).body, /\+ 2 more/);
console.log('all reminder tests passed');
